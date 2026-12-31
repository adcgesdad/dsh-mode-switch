/** DSH web module. All writes go through the same /mode command as typed input. */
window.__ModuleLoader__.load({
  id: 'dsh-mode-switch',
  factory(require) {
    const React = require('react');
    const { createPortal } = require('react-dom');
    const h = React.createElement;
    const zh = {
      names: new Map([['standard', '标准'], ['chat', '聊天'], ['ptc', 'PTC'], ['minimal', '极简'], ['cordis', '创造']]),
      mode: '模式', title: '切换模式', busy: '切换中…', empty: '暂无可用模式',
      failed: '未收到有效的切换结果', close: '关闭', loading: '加载中…', offline: '无法刷新模式列表',
      uncertain: '未确认切换结果，请在连接恢复后用 /mode 核对当前模式。',
      running: '当前回合正在执行，结束后可切换模式', retry: '重新加载',
    };
    const en = {
      names: new Map([['standard', 'Standard'], ['chat', 'Chat'], ['ptc', 'PTC'], ['minimal', 'Minimal'], ['cordis', 'Creator']]),
      mode: 'Mode', title: 'Switch mode', busy: 'Switching…', empty: 'No modes available',
      failed: 'Invalid switch response', close: 'Dismiss', loading: 'Loading…', offline: 'Could not refresh modes',
      uncertain: 'Switch unconfirmed. Check /mode after reconnecting.',
      running: 'Wait for the current turn to finish before switching', retry: 'Retry',
    };
    // DSH mirrors its active locale onto <html lang>.
    const copy = () => (document.documentElement.lang || navigator.language || '').toLowerCase().startsWith('zh') ? zh : en;
    const label = ({ id, name }, text) => (typeof name === 'string' && name.trim()) || text.names.get(id) || id;
    function watchLanguage(notify) {
      const observer = new MutationObserver(notify);
      observer.observe(document.documentElement, { attributeFilter: ['lang'] });
      return () => observer.disconnect();
    }

    // End the UI wait only. A lost reply does not imply the host cancelled the command.
    async function waitForReply(request, fallback) {
      const { promise, resolve } = Promise.withResolvers();
      const timer = setTimeout(() => resolve(fallback), 20000);
      try {
        return await Promise.race([request(), promise]);
      } catch {
        return fallback;
      } finally {
        clearTimeout(timer);
      }
    }

    function createClient(remote) {
      const offline = { error: true };
      const uncertain = { key: 'uncertain', persistent: true };
      return {
        roster() {
          return waitForReply(async () => {
            const result = await remote.agentPresets.list();
            const presets = result?.value?.presets;
            if (!result?.ok || !Array.isArray(presets)) return offline;
            return { items: presets.filter(p => typeof p?.id === 'string' && p.id.trim() && p.broken === undefined) };
          }, offline);
        },
        async switchMode(sessionId, id) {
          if (!sessionId) return { key: 'failed' };
          return waitForReply(async () => {
            const reply = await remote.commands.execute(sessionId, '/mode --id=' + encodeURIComponent(id), []);
            if (reply?.ok !== true) return uncertain;
            const result = reply.value?.result;
            if (result?.kind === 'success') return null;
            if (result?.kind !== 'error' || typeof result.text !== 'string' || !result.text) return uncertain;
            const prefix = '[ROLLBACK_FAILED] ';
            const persistent = result.text.startsWith(prefix);
            return { text: persistent ? result.text.slice(prefix.length) : result.text, persistent };
          }, uncertain);
        },
      };
    }

    const css = `
      .dms-trigger,.dms-item,.dms-dismiss {
        display:flex; align-items:center; gap:6px; padding:0 8px; border:0; border-radius:6px;
        color:var(--dsw-alias-label-primary,CanvasText); background:transparent; font:inherit; font-size:13px;
        cursor:pointer; white-space:nowrap;
      }
      .dms-trigger { min-height:28px; max-width:180px; font-weight:500 }
      .dms-trigger span,.dms-item span { overflow:hidden; text-overflow:ellipsis }
      .dms-trigger:hover,.dms-item:hover,.dms-item:focus-visible,.dms-dismiss:hover {
        background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.18));
      }
      .dms-trigger:disabled { opacity:.65; cursor:not-allowed }
      .dms-panel {
        position:fixed; z-index:10000; box-sizing:border-box; border-radius:8px; padding:4px;
        border:1px solid var(--dsw-alias-border-l2,GrayText); box-shadow:0 8px 24px #0003;
        background:var(--dsw-alias-bg-layer-3,Canvas);
        color:var(--dsw-alias-label-primary,CanvasText); font:13px/1.5 var(--dsw-font-family,system-ui),sans-serif;
        max-width:calc(100vw - 16px); overflow:auto; overscroll-behavior:contain;
      }
      .dms-menu { min-width:min(132px,100vw - 16px); max-height:min(360px,70vh) }
      .dms-caption { padding:5px 9px; font-size:12px; color:var(--dsw-alias-label-tertiary,inherit) }
      .dms-item { width:100%; min-height:32px; text-align:left }
      .dms-item::before { content:'✓'; visibility:hidden }
      .dms-item[aria-checked=true] { font-weight:600 }
      .dms-item[aria-checked=true]::before { visibility:visible }
      .dms-notice { display:flex; right:12px; top:52px; width:max-content; max-width:min(380px,95vw);
        max-height:70vh; padding:10px; overflow-wrap:anywhere }
    `;

    function useModeSwitch(copy, client, sessionId) {
      const [busy, setBusy] = React.useState(false);
      const [note, setNote] = React.useState(null);
      React.useEffect(() => {
        if (!note || note.persistent) return;
        const timer = setTimeout(() => setNote(null), 4000);
        return () => clearTimeout(timer);
      }, [note]);
      async function execute(id) {
        setBusy(true);
        setNote(null);
        try {
          setNote(await client.switchMode(sessionId, id));
        } finally {
          setBusy(false);
        }
      }
      return { busy, execute, note: note && (note.text ?? copy[note.key]), dismiss: () => setNote(null) };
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

    function ModeMenu({ copy, button, roster, current, close, pick, reload }) {
      const menu = React.useRef(null);
      useMenuPosition(button, menu, roster);
      React.useEffect(() => {
        function outside(event) {
          if (!button.current?.contains(event.target) && !menu.current?.contains(event.target)) close(false);
        }
        function move(event) {
          // Only a resize or a scroll that carries the trigger detaches the menu.
          if (event.target === window || event.target.contains?.(button.current)) close(false);
        }
        const controller = new AbortController();
        const { signal } = controller;
        document.addEventListener('pointerdown', outside, { capture: true, signal });
        document.addEventListener('focusin', outside, { signal });
        window.addEventListener('scroll', move, { capture: true, signal });
        window.addEventListener('resize', move, { signal });
        return () => controller.abort();
      }, [button, close]);

      function navigate(event) {
        const items = [...menu.current.querySelectorAll('button')];
        const i = items.indexOf(document.activeElement);
        const next = { Home: 0, End: items.length - 1, ArrowUp: i - 1, ArrowDown: i + 1 }[event.key];
        if (event.key !== 'Escape' && next === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') return close(true);
        if (items.length) items[(next + items.length) % items.length].focus();
      }

      return createPortal(h('div', {
        ref: menu, className: 'dms-panel dms-menu', role: 'menu', tabIndex: -1,
        'aria-label': copy.title, onKeyDown: navigate,
      },
      roster?.error && h('button', { type: 'button', role: 'menuitem', className: 'dms-item',
        onClick: reload }, copy.offline + ' · ' + copy.retry),
      !roster?.error && !roster?.items.length && h('div', { className: 'dms-caption' }, roster ? copy.empty : copy.loading),
      roster?.items?.map(option => h('button', {
        key: option.id, className: 'dms-item', type: 'button', tabIndex: -1,
        role: 'menuitemradio', 'aria-checked': option.id === current,
        onClick: () => pick(option.id),
      }, h('span', null, label(option, copy))))), document.body);
    }

    function Chip({ copy, client, sessionId, current, running }) {
      const [open, setOpen] = React.useState(false);
      const button = React.useRef(null);
      const [roster, setRoster] = React.useState(null);
      const preset = roster?.items?.find(item => item.id === current);
      const reload = () => setRoster(previous => ({ items: previous?.items, loading: true }));
      const switching = useModeSwitch(copy, client, sessionId);
      const disabled = switching.busy || running;
      const expanded = open && !disabled;
      React.useEffect(() => { if (running) setOpen(false); }, [running]);
      React.useEffect(() => {
        // A menu pick already has a label. Look up unseen external selections only once.
        const needsLabel = current && !preset && roster?.requestedFor !== current;
        if (!roster?.loading && !needsLabel) return;
        let active = true;
        client.roster().then(result => {
          if (active) setRoster({ ...result, requestedFor: current });
        });
        return () => { active = false; };
      }, [client, current, roster, preset]);
      const close = React.useCallback(restore => {
        setOpen(false);
        if (restore) button.current?.focus();
      }, []);
      function pick(id) {
        close(true);
        if (!disabled && id !== current) void switching.execute(id);
      }
      function toggle() {
        if (!open) reload();
        setOpen(!open);
      }
      const shown = current ? label(preset ?? { id: current }, copy) : copy.mode;
      return h(React.Fragment, null,
        h('style', null, css),
        h('button', {
          className: 'dms-trigger', type: 'button', ref: button, title: running ? copy.running : copy.title,
          'aria-haspopup': 'menu', 'aria-expanded': expanded, disabled,
          onClick: toggle,
          onKeyDown(event) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (!open) toggle();
            } else if (event.key === 'Escape') close(true);
          },
        }, h('span', null, switching.busy ? copy.busy : shown),
        h('small', { 'aria-hidden': true }, expanded ? '▴' : '▾')),
        expanded && h(ModeMenu, { copy, button, roster: roster?.loading ? null : roster, current, close, pick, reload }),
        switching.note && createPortal(h('div', { className: 'dms-panel dms-notice', role: 'alert' },
          switching.note,
          h('button', { className: 'dms-dismiss', type: 'button', 'aria-label': copy.close,
            onClick: switching.dismiss }, '×')), document.body),
      );
    }

    function SessionChip(props) {
      const current = props.useSessions(state =>
        state?.byId?.[props.sessionId]?.projectionValues?.agentPreset);
      const running = props.useSessions(state => state?.byId?.[props.sessionId]?.running === true);
      return h(Chip, { ...props, current: typeof current === 'string' ? current : null, running });
    }

    class ErrorBoundary extends React.Component {
      state = { error: null };
      static getDerivedStateFromError(error) {
        return { error: String(error?.message ?? error) };
      }
      render() {
        return this.state.error === null ? this.props.children :
          h('button', { type: 'button', title: this.state.error,
            onClick: () => this.setState({ error: null }) }, copy().mode + ' ×');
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
          const text = React.useSyncExternalStore(watchLanguage, copy);
          return h(ErrorBoundary, { key: props.sessionId }, h(View, { ...props, client, copy: text }));
        }
        ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, id: 'mode-switch', order: 2 }, ModeChip));
      },
    };
  },
});
