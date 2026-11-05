/**
 * dsh-mode-switch — browser half.
 *
 * A chip in the session header's utilities area. It reads the roster from the
 * `agentPresets` remote, marks the session's current preset from the `agentPreset`
 * projection value carried by the session summary, and switches by running the
 * host's own `/mode` command through the session face. All rebinding stays on the
 * host; this module only paints the menu.
 *
 * Dependency-light on purpose: `react` only, no primitive components and no
 * client locale service. The component closes over the host actions captured in
 * `apply()` instead of receiving them through slot props, and the menu is
 * positioned `fixed` from the button rectangle so a clipping ancestor cannot
 * swallow it.
 *
 * @module dsh-mode-switch/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-mode-switch',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Presets every deployment ships; used only when the roster read fails. */
    const FALLBACK_ROSTER = [{ id: 'standard' }, { id: 'ptc' }, { id: 'minimal' }, { id: 'cordis' }];

    const ZH = {
      chip: '模式',
      chipHint: '切换这个会话的运行模式',
      chipBusy: '正在切换…',
      standard: '标准',
      ptc: 'PTC',
      minimal: '极简',
      cordis: '创造',
      noSession: '这个会话还没连上，稍后再试',
      unknown: '这台机器上没有 /mode 命令',
      failed: '切换请求没有送到',
    };

    const EN = {
      chip: 'Mode',
      chipHint: 'Switch this session’s running mode',
      chipBusy: 'Switching…',
      standard: 'Standard',
      ptc: 'PTC',
      minimal: 'Minimal',
      cordis: 'Creator',
      noSession: 'This session is not connected yet; try again shortly',
      unknown: 'This deployment has no /mode command',
      failed: 'The switch request did not reach the host',
    };

    const lang = (document.documentElement.lang || navigator.language || '').toLowerCase();
    const COPY = lang.startsWith('zh') ? ZH : EN;

    const BUTTON_STYLE = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      minHeight: '28px',
      padding: '0 8px',
      border: 'none',
      borderRadius: '6px',
      background: 'transparent',
      color: 'var(--dsh-color-text)',
      font: 'inherit',
      fontSize: '13px',
      fontWeight: '500',
      lineHeight: '20px',
      maxWidth: '180px',
      whiteSpace: 'nowrap',
      cursor: 'pointer',
    };

    const CHEVRON_STYLE = { flex: 'none', fontSize: '10px', opacity: 0.65 };

    const MENU_STYLE = {
      position: 'fixed',
      zIndex: 1000,
      minWidth: '132px',
      padding: '4px',
      border: '1px solid var(--dsh-color-border)',
      borderRadius: '8px',
      background: 'var(--dsh-color-surface)',
      boxShadow: '0 8px 24px rgb(0 0 0 / 18%)',
    };

    const ITEM_STYLE = {
      display: 'block',
      width: '100%',
      padding: '6px 10px',
      border: 'none',
      borderRadius: '6px',
      background: 'transparent',
      color: 'var(--dsh-color-text)',
      font: 'inherit',
      fontSize: '13px',
      lineHeight: '20px',
      textAlign: 'left',
      whiteSpace: 'nowrap',
      cursor: 'pointer',
    };

    const NAME_STYLE = { minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis' };
    const NOTE_STYLE = {
      color: 'var(--dsh-color-text-secondary)',
      fontSize: '12px',
      lineHeight: '16px',
      whiteSpace: 'nowrap',
    };

    return {
      // cordis guards service access on the browser side too: touching ctx.sessions
      // or ctx.remote.* without a matching inject name throws at effect time (the
      // slot subtree then unmounts and the chip silently disappears). These four
      // are the same names the shipped agent-preset client module declares.
      inject: ['slots', 'sessions', 'remote', 'remote.agentPresets'],
      apply(ctx) {
        let rosterCache = null;

        /** @returns Selectable presets, read once. */
        async function readRoster() {
          if (rosterCache !== null) return rosterCache;
          try {
            const result = await ctx.remote.agentPresets.list();
            if (result !== null && result !== void 0 && result.ok) {
              const presets = (result.value?.presets ?? []).filter((preset) => preset.broken === void 0);
              if (presets.length > 0) {
                rosterCache = presets.map((preset) => ({
                  id: preset.id,
                  ...(preset.name === void 0 ? {} : { name: preset.name }),
                }));
                return rosterCache;
              }
            }
          } catch {
            // A deployment without the remote (or without a page-server bridge)
            // still gets the four shipped presets in the menu.
          }
          rosterCache = FALLBACK_ROSTER;
          return rosterCache;
        }

        /** @param sessionId Session to read. @returns Its preset id, or null. */
        function readCurrent(sessionId) {
          const summary = ctx.sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
          const value = summary?.projectionValues?.agentPreset;
          return typeof value === 'string' ? value : null;
        }

        /**
         * Ask the host to rebind this session.
         * @param sessionId Session to switch.
         * @param id Preset identity.
         * @returns Whether the request matched and reached the host.
         */
        async function switchMode(sessionId, id) {
          let binding;
          try {
            binding = ctx.sessions?.binding?.(sessionId);
          } catch (error) {
            return { ok: false, reason: error?.message ?? COPY.noSession };
          }
          const session = binding?.session;
          if (session === void 0 || typeof session.command !== 'function') {
            return { ok: false, reason: COPY.noSession };
          }
          try {
            const result = await session.command('/mode ' + id);
            if (result?.ok === false) return { ok: false, reason: result.error?.message ?? COPY.failed };
            if (result?.value?.matched === false) return { ok: false, reason: COPY.unknown };
            return { ok: true };
          } catch (error) {
            return { ok: false, reason: error?.message ?? COPY.failed };
          }
        }

        /**
         * @param props Slot props; only `sessionId` is used.
         * @returns The chip, its menu, and any transport note.
         */
        function ChipView({ sessionId }) {
          const [open, setOpen] = React.useState(false);
          const [menuAt, setMenuAt] = React.useState(null);
          const [hover, setHover] = React.useState(false);
          const [hoverItem, setHoverItem] = React.useState(null);
          const [busy, setBusy] = React.useState(false);
          const [roster, setRoster] = React.useState(null);
          const [current, setCurrent] = React.useState(null);
          const [note, setNote] = React.useState(null);
          const wrap = React.useRef(null);
          const noteTimer = React.useRef(null);

          React.useEffect(() => {
            let live = true;
            readRoster().then((options) => {
              if (live) setRoster(options);
            });
            return () => {
              live = false;
            };
          }, []);

          React.useEffect(() => {
            // A throw anywhere in here unmounts the whole slot subtree, so every
            // service touch stays individually guarded.
            const read = () => {
              try {
                setCurrent(readCurrent(sessionId));
              } catch {
                setCurrent(null);
              }
            };
            read();
            let stop;
            try {
              stop = ctx.sessions?.list?.subscribe?.(read);
            } catch {
              stop = undefined;
            }
            return typeof stop === 'function' ? stop : () => void 0;
          }, [sessionId]);

          React.useEffect(
            () => () => {
              if (noteTimer.current !== null) clearTimeout(noteTimer.current);
            },
            [],
          );

          // Close on outside click / Escape; also close on scroll or resize so a
          // fixed menu cannot drift away from its button.
          React.useEffect(() => {
            if (!open) return undefined;
            const onDown = (event) => {
              if (wrap.current !== null && !wrap.current.contains(event.target)) setOpen(false);
            };
            const onKey = (event) => {
              if (event.key === 'Escape') setOpen(false);
            };
            const onMove = () => setOpen(false);
            document.addEventListener('mousedown', onDown);
            document.addEventListener('keydown', onKey);
            window.addEventListener('scroll', onMove, true);
            window.addEventListener('resize', onMove);
            return () => {
              document.removeEventListener('mousedown', onDown);
              document.removeEventListener('keydown', onKey);
              window.removeEventListener('scroll', onMove, true);
              window.removeEventListener('resize', onMove);
            };
          }, [open]);

          const say = (text) => {
            setNote(text);
            if (noteTimer.current !== null) clearTimeout(noteTimer.current);
            noteTimer.current = setTimeout(() => setNote(null), 8000);
          };

          const toggle = () => {
            if (open) {
              setOpen(false);
              return;
            }
            const rect = wrap.current?.getBoundingClientRect?.();
            if (rect === void 0 || rect === null) return;
            setMenuAt({ top: Math.round(rect.bottom + 4), right: Math.round(window.innerWidth - rect.right) });
            setOpen(true);
          };

          const options = roster ?? FALLBACK_ROSTER;
          const label = (option) => option.name ?? COPY[option.id] ?? option.id;
          const shown = current === null ? COPY.chip : COPY[current] ?? current;

          const pick = async (id) => {
            setOpen(false);
            if (id === current || busy) return;
            setBusy(true);
            try {
              const outcome = await switchMode(sessionId, id);
              if (!outcome.ok) say(outcome.reason);
            } finally {
              setBusy(false);
            }
          };

          return h(
            React.Fragment,
            null,
            h(
              'span',
              { ref: wrap, style: { position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '6px' } },
              h(
                'button',
                {
                  type: 'button',
                  'aria-haspopup': 'menu',
                  'aria-expanded': open,
                  title: COPY.chipHint,
                  disabled: busy,
                  onClick: toggle,
                  onMouseEnter: () => setHover(true),
                  onMouseLeave: () => setHover(false),
                  style: {
                    ...BUTTON_STYLE,
                    ...(hover && !busy ? { background: 'var(--dsh-color-surface-hover)' } : null),
                  },
                },
                h('span', { style: NAME_STYLE }, busy ? COPY.chipBusy : shown),
                h('span', { style: CHEVRON_STYLE }, '\u25BE'),
              ),
            ),
            open && menuAt !== null && !busy
              ? h(
                  'div',
                  { role: 'menu', style: { ...MENU_STYLE, top: menuAt.top + 'px', right: menuAt.right + 'px' } },
                  options.map((option) =>
                    h(
                      'button',
                      {
                        key: option.id,
                        type: 'button',
                        role: 'menuitemradio',
                        'aria-checked': option.id === current,
                        onMouseEnter: () => setHoverItem(option.id),
                        onMouseLeave: () => setHoverItem(null),
                        onMouseDown: (event) => event.preventDefault(),
                        onClick: () => void pick(option.id),
                        style: {
                          ...ITEM_STYLE,
                          ...(option.id === current ? { fontWeight: '600' } : null),
                          ...(hoverItem === option.id ? { background: 'var(--dsh-color-surface-hover)' } : null),
                        },
                      },
                      label(option),
                    ),
                  ),
                )
              : null,
            note === null ? null : h('span', { role: 'status', style: NOTE_STYLE }, note),
          );
        }

        /**
         * Renders the chip. A throw inside the view path still leaves a visible,
         * clickable button whose tooltip carries the message, instead of an empty
         * slot that looks like the plugin never loaded.
         *
         * @param props Slot props.
         * @returns The chip or a diagnostic button.
         */
        function ModeChip(props) {
          try {
            return ChipView(props);
          } catch (error) {
            return h(
              'button',
              {
                type: 'button',
                title: String(error?.message ?? error),
                style: BUTTON_STYLE,
              },
              COPY.chip + ' ×',
            );
          }
        }

        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register(
            { name: 'conversation.session.header.utilities', id: 'mode-switch', order: 2 },
            ModeChip,
          ),
        );
      },
    };
  },
});
