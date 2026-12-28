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
 * positioned `fixed` (measured, then offset — see the layout effect in
 * `ChipView`) so neither a clipping ancestor nor a skin's transformed header
 * can drag it away from the button.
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
      // Only a starting value: the layout effect replaces it with an opaque blend,
      // because skins may resolve this token to a translucent glass colour.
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

    const ELEVATED_LIGHT = { r: 255, g: 255, b: 255 };
    const ELEVATED_DARK = { r: 38, g: 38, b: 38 };

    /**
     * @param value CSS colour.
     * @returns {{ r: number, g: number, b: number, a: number } | null} Null when unparsable.
     */
    function parseColor(value) {
      const match = /rgba?\(([^)]+)\)/.exec(value ?? '');
      if (match === null) return null;
      const parts = match[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return null;
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    }

    /** @returns The opaque colour painted behind the menu. */
    function pageBackground() {
      for (const el of [document.body, document.documentElement]) {
        if (el === null || el === void 0) continue;
        const color = parseColor(getComputedStyle(el).backgroundColor);
        if (color !== null && color.a >= 1) return color;
      }
      let dark = false;
      try {
        dark =
          document.documentElement.dataset.theme === 'dark' ||
          document.documentElement.classList.contains('dark') ||
          window.matchMedia('(prefers-color-scheme: dark)').matches;
      } catch {
        // A missing matchMedia only costs us the preferred tone.
      }
      return dark ? { ...ELEVATED_DARK, a: 1 } : { ...ELEVATED_LIGHT, a: 1 };
    }

    /**
     * Skins hand out translucent surfaces (glass panels), so a menu painted with
     * `--dsh-color-surface` lets the conversation underneath show through. Blend
     * whatever that token resolves to over the page; if it is fully transparent,
     * fall back to an elevated tone instead of the page colour.
     * @param el The menu element.
     * @returns An opaque `rgb()` string.
     */
    function opaqueSurface(el) {
      const own = parseColor(getComputedStyle(el).backgroundColor);
      const page = pageBackground();
      const dark = page.r + page.g + page.b < 384;
      if (own === null || own.a <= 0.02) {
        const base = dark ? ELEVATED_DARK : ELEVATED_LIGHT;
        return `rgb(${base.r}, ${base.g}, ${base.b})`;
      }
      if (own.a >= 1) return `rgb(${own.r}, ${own.g}, ${own.b})`;
      // A near-transparent surface blended over the page would be impossible to
      // tell apart from it, so those blend over an elevated tone instead.
      const base = own.a < 0.35 ? (dark ? ELEVATED_DARK : ELEVATED_LIGHT) : page;
      const mix = (c, d) => Math.round(c * own.a + d * (1 - own.a));
      return `rgb(${mix(own.r, base.r)}, ${mix(own.g, base.g)}, ${mix(own.b, base.b)})`;
    }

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
      // slot subtree then unmounts and the chip silently disappears). `remote:agentPresets`
      // is the canonical v0.4 associate name (the shipped client module uses the same).
      inject: ['slots', 'sessions', 'remote', 'remote:agentPresets', 'remote:commands'],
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

        /**
         * Ask the host to rebind this session.
         * @param sessionId Session to switch.
         * @param id Preset identity.
         * @returns Whether the request matched and reached the host.
         */
        async function switchMode(sessionId, id) {
          try {
            /* DSH 0.4 executes slash commands through the commands Remote; the
             * session binding's `session` is a snapshot store with no `.command`. */
            const result = await ctx.remote.commands.execute(sessionId, '/mode ' + id, []);
            if (result?.ok === false) return { ok: false, reason: result.error?.message ?? COPY.failed };
            if (result?.value === void 0) return { ok: false, reason: COPY.unknown };
            const command = result.value.result;
            if (command?.kind === 'error') return { ok: false, reason: command.text ?? COPY.failed };
            return { ok: true };
          } catch (error) {
            return { ok: false, reason: error?.message ?? COPY.failed };
          }
        }

        /**
         * Subscribe to the session's recorded preset through the slot-provided
         * `useSessions` hook (the v0.4 session list store; the old
         * `ctx.sessions.list` no longer exists).
         * @param useSessions Root hook passed to every session slot occupant.
         * @param sessionId Session to read.
         * @returns Preset id, or null while none is recorded.
         */
        function useProjectedPreset(useSessions, sessionId) {
          return useSessions((state) => {
            const value = state?.byId?.[sessionId]?.projectionValues?.agentPreset;
            return typeof value === 'string' ? value : null;
          });
        }

        /**
         * @param props Slot props plus the resolved `current` preset.
         * @returns The chip, its menu, and any transport note.
         */
        function ChipBody({ sessionId, current }) {
          const [open, setOpen] = React.useState(false);
          const [menuBox, setMenuBox] = React.useState(null);
          const [hover, setHover] = React.useState(false);
          const [hoverItem, setHoverItem] = React.useState(null);
          const [busy, setBusy] = React.useState(false);
          const [roster, setRoster] = React.useState(null);
          const [note, setNote] = React.useState(null);
          const wrap = React.useRef(null);
          const menu = React.useRef(null);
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

          // The menu is `fixed` so a clipping ancestor cannot swallow it, but a
          // transformed ancestor (a skin animating the session header turns it
          // into one) re-anchors `fixed` to itself — the viewport maths then
          // lands the menu down and to the left. So: pin the menu to 0/0, read
          // where the containing block actually is, and write back the offset
          // that puts it under the button. Works with or without a transform.
          React.useLayoutEffect(() => {
            if (!open) {
              setMenuBox(null);
              return;
            }
            const button = wrap.current?.firstElementChild;
            const el = menu.current;
            if (button === null || button === void 0 || el === null || el === void 0) return;
            const anchor = button.getBoundingClientRect();
            const atOrigin = el.getBoundingClientRect();
            const scale = el.offsetWidth > 0 ? atOrigin.width / el.offsetWidth : 1;
            const width = el.offsetWidth * scale;
            const height = el.offsetHeight * scale;
            const vw = document.documentElement.clientWidth;
            const vh = window.innerHeight;
            const left = Math.max(8, Math.min(anchor.right - width, vw - width - 8));
            let top = anchor.bottom + 4;
            if (top + height > vh - 8) top = Math.max(8, vh - height - 8);
            setMenuBox({
              left: (left - atOrigin.left) / scale,
              top: (top - atOrigin.top) / scale,
              background: opaqueSurface(el),
            });
          }, [open, roster]);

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
              // The menu is rendered as a sibling of the anchor (so a clipping
              // ancestor cannot hide it); clicks inside the menu must not count
              // as outside clicks, or mousedown closes it before click fires.
              if (wrap.current === null) return;
              if (wrap.current.contains(event.target)) return;
              if (menu.current !== null && menu.current.contains(event.target)) return;
              setOpen(false);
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
            setOpen(!open);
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
            open && !busy
              ? h(
                  'div',
                  {
                    ref: menu,
                    role: 'menu',
                    style: {
                      ...MENU_STYLE,
                      left: (menuBox === null ? 0 : menuBox.left) + 'px',
                      top: (menuBox === null ? 0 : menuBox.top) + 'px',
                      visibility: menuBox === null ? 'hidden' : 'visible',
                      ...(menuBox === null ? null : { background: menuBox.background }),
                    },
                  },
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
         * @param props Slot props.
         * @returns The chip, following the session's projection reactively.
         */
        function ChipWithSessions(props) {
          const current = useProjectedPreset(props.useSessions, props.sessionId);
          return ChipBody({ ...props, current });
        }

        /**
         * @param props Slot props; falls back to no current preset when the
         * deployment does not hand `useSessions` to this slot.
         * @returns The chip.
         */
        function ChipView(props) {
          if (typeof props.useSessions === 'function') return ChipWithSessions(props);
          return ChipBody({ ...props, current: null });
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
