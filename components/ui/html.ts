// Shared class strings for the exact-HTML presentation port
// (staff-doctor-dashboard.html). Values mirror the source CSS:
// .card/.pad, .primary/.secondary/.danger-btn, .badge, .field/.control,
// .section-head, .empty-state. HTML token names first, old token names
// as fallbacks so this slice renders before/after the globals rewrite.

/** .card — glass card: radius 20, line border, sheen + shadow, blur. */
export const CARD =
  'overflow-hidden rounded-[20px] border border-[var(--line)] bg-[var(--card,var(--surface))] shadow-[var(--glass-sheen),var(--shadow)] [backdrop-filter:var(--glass-blur)]';

/** .card.pad — 20px padding, 15px on small screens. */
export const CARD_PAD = `${CARD} p-[15px] min-[621px]:p-5`;

/** .request-card — radius 16, padding 16. */
export const REQUEST_CARD =
  'rounded-[16px] border border-[var(--line)] bg-[var(--card,var(--surface))] p-4 shadow-[var(--glass-sheen),var(--shadow)] [backdrop-filter:var(--glass-blur)]';

/** .primary — gradient brand button, min-height 44 (UX layer). */
export const BTN_PRIMARY =
  'inline-flex min-h-[44px] items-center justify-center gap-[7px] rounded-[11px] border border-[var(--button-fill,var(--brand))] bg-[image:var(--grad-btn,linear-gradient(135deg,var(--brand),var(--brand-strong)))] px-[15px] text-[12px] font-[800] text-[var(--button-text,var(--on-brand))] shadow-[inset_0_1px_0_rgba(255,255,255,.35),0_8px_20px_color-mix(in_srgb,var(--brand)_26%,transparent)] transition-[background,border-color,transform] duration-150 hover:border-[var(--button-hover,var(--brand-strong))] hover:bg-[image:var(--grad-btn-hover,linear-gradient(135deg,var(--brand-strong),var(--brand-strong)))] active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-[.55] disabled:shadow-none';

/** .secondary — card surface, line border. */
export const BTN_SECONDARY =
  'inline-flex min-h-[44px] items-center justify-center gap-[7px] rounded-[11px] border border-[var(--line)] bg-[var(--card,var(--surface))] px-[15px] text-[12px] font-[800] text-[var(--text,var(--ink))] transition-[background,border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-[.55] disabled:shadow-none';

/** .danger-btn — transparent, red-tinted border, red label. */
export const BTN_DANGER =
  'inline-flex min-h-[44px] items-center justify-center gap-[7px] rounded-[11px] border border-[color-mix(in_srgb,var(--red,var(--destructive))_35%,var(--line))] bg-transparent px-[15px] text-[12px] font-[800] text-[var(--red,var(--destructive))] transition-[background,border-color,transform] duration-150 hover:bg-[var(--red-bg,var(--brand-soft))] active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-[.55] disabled:shadow-none';

/** .badge base (UX layer: 10px/850, padding 6/9, nowrap) — tone by caller. */
export const BADGE =
  'inline-flex max-w-full items-center gap-[5px] whitespace-nowrap rounded-full px-[9px] py-[6px] text-left text-[10px] font-[850] leading-[1.25]';

export const BADGE_TONE = {
  green: 'bg-[var(--green-bg,var(--brand-softer))] text-[var(--green,var(--success))]',
  amber: 'bg-[var(--amber-bg,var(--brand-soft))] text-[var(--amber)]',
  blue: 'bg-[var(--blue-bg,var(--brand-softer))] text-[var(--blue,var(--brand-strong))]',
  red: 'bg-[var(--red-bg,var(--brand-soft))] text-[var(--red,var(--destructive))]',
  brand: 'bg-[var(--brand-soft)] text-[var(--brand-strong)]',
} as const;

export type BadgeTone = keyof typeof BADGE_TONE;

/** .hero — flex end-aligned, margin-bottom 24 (20 mobile, stacked). */
export const HERO =
  'mb-5 flex flex-col items-start justify-between gap-5 min-[621px]:mb-6 min-[621px]:flex-row min-[621px]:items-end';

/** .hero h1 — display font, clamp 32–46, tight tracking, hero-title. */
export const HERO_TITLE =
  'm-0 font-[family-name:var(--font-display)] text-[36px] font-[760] leading-[1] tracking-[-.045em] text-[var(--hero-title,var(--title,var(--ink)))] min-[621px]:text-[clamp(32px,4vw,46px)]';

/** .hero p — muted, margin-top 9. */
export const HERO_SUB = 'mb-0 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]';

/** .snapshot — taupe 11px/720, no wrap on desktop. */
export const SNAPSHOT =
  'text-[11px] font-[720] text-[var(--taupe)] min-[621px]:whitespace-nowrap';

/** .section-head + h2 + .section-sub (UX layer: sub 12px). */
export const SECTION_HEAD =
  'mb-[15px] flex items-start justify-between gap-[14px]';
export const SECTION_TITLE =
  'm-0 font-[family-name:var(--font-display)] text-[19px] font-[700] leading-[1.2] tracking-[-.018em] text-[var(--title,var(--ink))]';
export const SECTION_SUB = 'mb-0 mt-1 text-[12px] text-[var(--muted)]';

/** .link-btn (UX layer: 12px, min-height 36; kept 44 for touch). */
export const LINK_BTN =
  'inline-flex min-h-[44px] shrink-0 items-center gap-[3px] px-1 py-2 text-[12px] font-[800] text-[var(--accent-text,var(--brand))] transition-transform active:scale-[.98]';

/** .field label — muted 10px/720 grid gap 5. */
export const FIELD =
  'grid gap-[5px] text-[10px] font-[720] text-[var(--muted)]';

/** .control — field surface, radius 12, min-height 44, brand focus ring. */
export const CONTROL =
  'min-h-[44px] w-full rounded-[12px] border border-[var(--line)] bg-[var(--field,var(--field-bg))] px-[10px] py-2 text-[var(--text,var(--ink))] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]';

/** .empty-state — dashed taupe border, radius 16, padding 32, centered. */
export const EMPTY_STATE =
  'rounded-[16px] border border-dashed border-[var(--taupe)] p-8 text-center text-[13px] text-[var(--muted)]';

/** .toolbar — flex wrap gap 8, margin-bottom 16. */
export const TOOLBAR = 'mb-4 flex flex-wrap items-center gap-2';

/** .segmented — field track, radius 12, padding 3. */
export const SEGMENTED =
  'inline-flex max-w-full gap-[2px] overflow-x-auto rounded-[12px] border border-[var(--line)] bg-[var(--field,var(--field-bg))] p-[3px]';

/** .seg-btn (UX layer: padding 10/14, 12px, min-height 40; kept 44). */
export const SEG_BTN =
  'inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] px-[14px] py-[10px] text-[12px] font-[780] text-[var(--muted)] transition-[background,color,transform] duration-150 active:scale-[.98]';
export const SEG_BTN_ACTIVE =
  'bg-[var(--card,var(--surface))] text-[var(--text,var(--ink))] shadow-[0_1px_5px_rgba(42,26,14,.09)]';

/** .work-icon — 38px tint-gradient tile, radius 11, brand glyph. */
export const ICON_TILE =
  'flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-[image:var(--grad-tint,linear-gradient(135deg,var(--brand-soft),var(--brand-soft)))] text-[var(--brand)]';

/** .action-row — flex wrap gap 7, margin-top 12. */
export const ACTION_ROW = 'mt-3 flex flex-wrap gap-[7px]';

/** .insight — brand-soft gradient callout, radius 16, padding 15/17. */
export const INSIGHT =
  'mb-[15px] flex flex-wrap items-center gap-3 rounded-[16px] border border-[var(--line)] bg-[linear-gradient(135deg,var(--brand-soft),var(--card)_70%)] px-[17px] py-[15px]';
export const INSIGHT_P = 'm-0 min-w-[260px] flex-1 text-[12px] leading-[1.45] text-[var(--text)]';

/** .howto — end-of-day step strip (billing). */
export const HOWTO = 'mb-[14px] flex flex-wrap gap-2';
export const HOWTO_STEP =
  'min-w-[150px] flex-1 rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-3 py-[10px] text-[11px] leading-[1.45] text-[var(--muted)]';

/** .mini-list/.mini-row — 11.5px title, 9.5px muted sub, 10px padding. */
export const MINI_ROW =
  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] border-b border-[var(--line)] py-[10px] last:border-b-0';
export const MINI_TITLE = 'block text-[11.5px] font-[700] leading-[1.35] text-[var(--title)]';
export const MINI_SUB = 'mt-[2px] block text-[9.5px] leading-[1.4] text-[var(--muted)]';

/** .fact — raised tile, radius 10, 9px label / 11px value. */
export const FACT = 'rounded-[10px] border border-[var(--line)] bg-[var(--raised)] p-[9px]';
export const FACT_LABEL = 'block text-[9px] leading-[1.35] text-[var(--muted)]';
export const FACT_VALUE = 'mt-[2px] block text-[11px] font-[700] leading-[1.35] text-[var(--title)]';

/** .template-btn — chip pill, 10px/760 (44px target kept for tablet). */
export const TEMPLATE_BTN =
  'inline-flex min-h-[44px] items-center rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-[10px] py-[7px] text-[10px] font-[760] text-[var(--chip-text)] transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.98]';

/** .reply-chip — bordered chip surface (client pet chips). */
export const REPLY_CHIP =
  'inline-flex max-w-full items-center gap-[5px] whitespace-nowrap rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-[9px] py-[6px] text-[10px] font-[850] leading-[1.25] text-[var(--chip-text)]';
