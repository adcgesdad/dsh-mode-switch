/** DSH web module. All writes go through the same /mode command as typed input. */
window.__ModuleLoader__.load({
  id: 'dsh-mode-switch',
  factory(require) {
    const React = require('react');
    const { createPortal } = require('react-dom');
    const h = React.createElement;
    const zh = (document.documentElement.lang || navigator.language || '').toLowerCase().startsWith('zh');
    const copy = zh ? {
      mode: '模式', title: '切换模式', busy: '切换中…', empty: '暂无可用模式',
      failed: '未收到有效的切换结果', close: '关闭', loading: '加载中…', offline: '无法刷新模式列表',
      names: ['标准', 'PTC', '极简', '创造'],
    } : {
      mode: 'Mode', title: 'Switch mode', busy: 'Switching…', empty: 'No modes available',
      failed: 'Invalid switch response', close: 'Dismiss', loading: 'Loading…', offline: 'Could not refresh modes',
      names: ['Standard', 'PTC', 'Minimal', 'Creator'],
    };
    const fallback = ['standard', 'ptc', 'minimal', 'cordis'].map((id, i) => ({ id, name: copy.names[i] }));
    const label = option => option.name || fallback.find(p => p.id === option.id)?.name || option.id;

    function createClient(remote) {
      let cache;
      let pending;
      async function refresh() {
        try {
          const result = await remote.agentPresets.list();
          const presets = result?.value?.presets;
          if (!result?.ok || !Array.isArray(presets)) throw Error(copy.offline);
          const items = presets.filter(p => typeof p?.id === 'string' && p.id.trim() && p.broken === undefined);
          cache = { items, expires: Date.now() + 30_000 };
          return cache;
        } catch {
          // Never extend the TTL on failure. Retry on the next open.
          return { items: cache?.items ?? fallback, stale: true };
        }
      }
      return {
        roster() {
          if (cache && cache.expires > Date.now()) return Promise.resolve(cache);
          pending ??= refresh().finally(() => { pending = undefined; });
          return pending;
        },
        async switchMode(sessionId, id) {
          const remoteFailure = reason => '[REMOTE_FAILED] ' + (reason || copy.failed);
          if (!sessionId) return remoteFailure();
          try {
            const reply = await remote.commands.execute(sessionId, '/mode ' + id, []);
            if (reply?.ok !== true) return remoteFailure(reply?.error?.message);
            const result = reply.value?.result;
            if (result?.kind === 'success') return null;
            return result?.kind === 'error' && typeof result.text === 'string' && result.text
              ? result.text : remoteFailure();
          } catch (error) {
            return remoteFailure(error?.message);
          }
        },
      };
    }

    const css = `
      .dms-trigger,.dms-item,.dms-dismiss {
        display:flex; align-items:center; gap:6px; padding:0 8px; border:0; border-radius:6px;
        color:var(--dsh-color-text,CanvasText); background:transparent; font:inherit; font-size:13px;
        cursor:pointer; white-space:nowrap;
      }
      .dms-trigger { min-height:28px; max-width:180px; font-weight:500 }
      .dms-trigger span,.dms-item span { overflow:hidden; text-overflow:ellipsis }
      .dms-trigger:hover,.dms-item:hover,.dms-item:focus-visible,.dms-dismiss:hover {
        background:var(--dsh-color-surface-hover,rgba(128,128,128,.18));
      }
      .dms-trigger:disabled { opacity:.65; cursor:wait }
      .dms-panel {
        position:fixed; z-index:10000; box-sizing:border-box; border-radius:8px; padding:4px;
        border:1px solid var(--dsh-color-border,GrayText); box-shadow:0 8px 24px #0003;
        background:linear-gradient(var(--dsh-color-surface,transparent),var(--dsh-color-surface,transparent)),Canvas;
        color:var(--dsh-color-text,CanvasText); font:13px/1.5 system-ui,sans-serif;
        max-width:calc(100vw - 16px); overflow:auto; overscroll-behavior:contain;
      }
      .dms-menu { min-width:min(160px,100vw - 16px); max-height:min(360px,70vh) }
      .dms-caption { padding:5px 9px; font-size:12px; color:var(--dsh-color-text-secondary,inherit) }
      .dms-item { width:100%; min-height:32px; text-align:left }
      .dms-item::before { content:'✓'; visibility:hidden }
      .dms-item[aria-checked=true] { font-weight:600 }
      .dms-item[aria-checked=true]::before { visibility:visible }
      .dms-notice { display:flex; right:12px; top:52px; width:max-content; max-width:min(380px,95vw);
        max-height:70vh; padding:10px; overflow-wrap:anywhere }
    `;

    function usePresetRoster(client, open) {
      const [roster, setRoster] = React.useState(null);
      React.useEffect(() => {
        let active = true;
        if (open) client.roster().then(value => { if (active) setRoster(value); });
        else setRoster(null);
        return () => { active = false; };
      }, [client, open]);
      return roster;
    }

    function useModeSwitch(client, sessionId) {
      const [busy, setBusy] = React.useState(false);
      const [note, setNote] = React.useState(null);
      const sticky = note?.startsWith('[ROLLBACK_FAILED]');
      React.useEffect(() => {
        if (!note || sticky) return;
        const timer = setTimeout(() => setNote(null), 4000);
        return () => clearTimeout(timer);
      }, [note, sticky]);
      async function execute(id) {
        if (busy) return;
        setBusy(true);
        setNote(null);
        try {
          setNote(await client.switchMode(sessionId, id));
        } finally {
          setBusy(false);
        }
      }
      return { busy, execute, note: note?.replace(/^\[[A-Z_]+\] /, ''), dismiss: () => setNote(null) };
    }

    function useMenuPosition(button, menu, roster) {
      React.useLayoutEffect(() => {
        const el = menu.current;
        const anchor = button.current.getBoundingClientRect();
        const { width, height } = el.getBoundingClientRect();
        const vw = document.documentElement.clientWidth;
        const vh = window.innerHeight;
        const below = anchor.bottom + 4;
        const above = anchor.top - 4 - height;
        const top = below + height > vh - 8 && above >= 8 ? above : below;
        el.style.left = Math.max(8, Math.min(anchor.right - width, vw - width - 8)) + 'px';
        el.style.top = Math.max(8, Math.min(top, vh - height - 8)) + 'px';
        const active = el.querySelector('[aria-checked=true]') ?? el.querySelector('button');
        (active ?? el).focus({ preventScroll: true });
        if (active) el.scrollTop = Math.max(0, active.offsetTop - el.clientHeight / 2);
      }, [button, menu, roster]);
    }

    function ModeMenu({ button, roster, current, close, pick }) {
      const menu = React.useRef(null);
      useMenuPosition(button, menu, roster);
      React.useEffect(() => {
        function outside(event) {
          if (!button.current?.contains(event.target) && !menu.current?.contains(event.target)) close(false);
        }
        function move(event) {
          if (event.target === window || !menu.current?.contains(event.target)) close(false);
        }
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('focusin', outside);
        window.addEventListener('scroll', move, true);
        window.addEventListener('resize', move);
        return () => {
          document.removeEventListener('pointerdown', outside, true);
          document.removeEventListener('focusin', outside);
          window.removeEventListener('scroll', move, true);
          window.removeEventListener('resize', move);
        };
      }, [button, close]);

      function navigate(event) {
        const keys = ['ArrowDown', 'ArrowUp', 'Escape', 'Home', 'End'];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') return close(true);
        const items = Array.from(menu.current.querySelectorAll('button'));
        if (!items.length) return;
        const index = items.indexOf(document.activeElement);
        const next = { Home: 0, End: items.length - 1, ArrowUp: index - 1, ArrowDown: index + 1 };
        items[(next[event.key] + items.length) % items.length].focus();
      }

      return createPortal(h('div', {
        ref: menu, className: 'dms-panel dms-menu', role: 'menu', tabIndex: -1,
        'aria-label': copy.title, onKeyDown: navigate,
      },
      h('div', { className: 'dms-caption' }, copy.title),
      roster?.stale && h('div', { className: 'dms-caption', role: 'status' }, copy.offline),
      !roster?.items.length && h('div', { className: 'dms-caption' }, roster ? copy.empty : copy.loading),
      roster?.items.map(option => h('button', {
        key: option.id, className: 'dms-item', type: 'button', tabIndex: -1,
        role: 'menuitemradio', 'aria-checked': option.id === current,
        onClick: () => pick(option.id),
      }, h('span', null, label(option))))), document.body);
    }

    function Chip({ client, sessionId, current }) {
      const [open, setOpen] = React.useState(false);
      const button = React.useRef(null);
      const roster = usePresetRoster(client, open);
      const switching = useModeSwitch(client, sessionId);
      const close = React.useCallback(restore => {
        setOpen(false);
        if (restore) button.current?.focus();
      }, []);
      function pick(id) {
        close(true);
        if (id !== current) void switching.execute(id);
      }
      return h(React.Fragment, null,
        h('style', null, css),
        h('button', {
          className: 'dms-trigger', type: 'button', ref: button, title: copy.title,
          'aria-haspopup': 'menu', 'aria-expanded': open, disabled: switching.busy,
          onClick: () => setOpen(value => !value),
          onKeyDown(event) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
            } else if (event.key === 'Escape') close(true);
          },
        }, h('span', null, switching.busy ? copy.busy : current ? label({ id: current }) : copy.mode),
        h('small', { 'aria-hidden': true }, open ? '▴' : '▾')),
        open && h(ModeMenu, { button, roster, current, close, pick }),
        switching.note && createPortal(h('div', { className: 'dms-panel dms-notice', role: 'alert' },
          switching.note,
          h('button', { className: 'dms-dismiss', type: 'button', 'aria-label': copy.close,
            onClick: switching.dismiss }, '×')), document.body),
      );
    }

    function SessionChip(props) {
      const current = props.useSessions(state =>
        state?.byId?.[props.sessionId]?.projectionValues?.agentPreset);
      return h(Chip, { ...props, current: typeof current === 'string' ? current : null });
    }

    class ErrorBoundary extends React.Component {
      state = { error: null };
      static getDerivedStateFromError(error) {
        return { error: String(error?.message ?? error) };
      }
      render() {
        return this.state.error === null ? this.props.children :
          h('button', { type: 'button', title: this.state.error,
            onClick: () => this.setState({ error: null }) }, copy.mode + ' ×');
      }
    }

    return {
      inject: ['slots', 'remote', 'remote:agentPresets', 'remote:commands'],
      apply(ctx) {
        const client = createClient(ctx.remote);
        const slot = 'conversation.session.header.utilities';
        function ModeChip(props) {
          // Remount on session change so old promises cannot affect the new chip.
          const View = typeof props.useSessions === 'function' ? SessionChip : Chip;
          return h(ErrorBoundary, { key: props.sessionId }, h(View, { ...props, client }));
        }
        ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, id: 'mode-switch', order: 2 }, ModeChip));
      },
    };
  },
});
