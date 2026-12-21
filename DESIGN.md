---
version: 3.0
name: Pine Green Archival Bookshelf & Book-Page Craft
description: Tactile warm cotton book-page & wooden library bookshelf design system in deep pine green and warm archival paper, unified across the native Android Workbook App, offline HTML workbooks, PC Tailscale hub, and PWA bookshelf.
colors:
  # Day — Sunlit Study: Warm Cotton Book Page & Deep Pine Cloth
  paper-bg: "#EDE5D6"
  surface: "#FBF8F1"
  surface-soft: "#F2EBDC"
  surface-elevated: "#FFFDF8"
  border: "#DCD2BF"
  border-strong: "#C5B79E"
  ink: "#221E18"
  ink-muted: "#6E6557"
  primary: "#145349"
  primary-hover: "#0E3E36"
  primary-soft: "#E3EFEA"
  secondary: "#A85A18"
  secondary-soft: "#F7EBDA"
  done: "#1D6B45"
  done-soft: "#E3F2EA"
  danger: "#B42318"
  danger-soft: "#FCEAE8"
  shelf-wood-top: "#DFD1B8"
  shelf-wood-face: "#C9B696"
  shelf-wood-edge: "#AE9978"
  page-edge-1: "#EFE7D6"
  page-edge-2: "#E2D6BF"
  page-edge-3: "#D2C3A8"
  # Night — Lamp-Lit Study: Dark Book-Cloth & Walnut Shelf
  dark-bg: "#121513"
  dark-surface: "#1C211E"
  dark-surface-soft: "#242B27"
  dark-border: "#2F3833"
  dark-border-strong: "#414D46"
  dark-ink: "#EAE4D7"
  dark-ink-muted: "#989284"
  dark-primary: "#2E9E89"
  dark-primary-glow: "#52C9B2"
  dark-primary-soft: "#1A332D"
  dark-secondary: "#D99438"
  dark-done: "#3BB273"
  dark-danger: "#EB6767"
  dark-shelf-wood-top: "#3A3228"
  dark-shelf-wood-face: "#25201A"
  dark-shelf-wood-edge: "#191511"
  # Stylus Ink Palette
  ink-black: "#1F1D1A"
  ink-red: "#B42318"
  ink-blue: "#1D4ED8"
  ink-green: "#145349"
  ink-amber: "#A85A18"
typography:
  headline-lg:
    fontFamily: "\"Noto Serif SC\", \"Songti SC\", \"STSong\", Georgia, serif"
    fontSize: 26px
    fontWeight: 700
    lineHeight: 1.28
    letterSpacing: -0.01em
  headline-md:
    fontFamily: "\"Noto Serif SC\", \"Songti SC\", \"STSong\", Georgia, serif"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 1.38
  body-md:
    fontFamily: "\"OPPO Sans\", \"HarmonyOS Sans SC\", \"PingFang SC\", \"Microsoft YaHei UI\", -apple-system, sans-serif"
    fontSize: 15.5px
    fontWeight: 400
    lineHeight: 1.76
  math:
    fontFamily: "\"Cambria Math\", \"STIX Two Math\", \"Times New Roman\", Georgia, serif"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.62
  mono:
    fontFamily: "\"JetBrains Mono\", \"Cascadia Code\", Consolas, monospace"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.5
rounded:
  xs: 4px
  sm: 6px
  md: 10px
  lg: 14px
  full: 999px
spacing:
  xs: 4px
  sm: 8px
  md: 14px
  lg: 20px
  xl: 28px
components:
  hardcover-book:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: 18px
  book-page-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: 20px
  stationery-button:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    height: 42px
---

# Learn-Everything — Pine Green Archival Bookshelf & Book-Page Craft

## Overview
A calm, tactile **engineering study bookshelf and real book-page** experience built for Android tablets with 120Hz stylus support (deeply tuned on OnePlus Pad + Stylo) and cross-device desktop/PWA study. Replaces translucent glassmorphism with authentic printed-book materiality: warm cotton archival paper, deep pine-green linen bookbinding, layered fore-edge page stacks, physical wooden shelf ledges, and a responsive **book pop-out** selection animation when pulling a workbook off the shelf.

## Colors
- **Day (Sunlit Study)**: Warm oatmeal study backdrop (`#EDE5D6`), cotton book-page surface (`#FBF8F1`), sepia-charcoal printing ink (`#221E18`), deep pine-forest cloth (`#145349`), warm brass-ochre crash accent (`#A85A18`), and natural oak shelf planks (`#DFD1B8` → `#C9B696`).
- **Night (Lamp-Lit Study)**: Warm pine-charcoal study wall (`#121513`), matte dark book-paper (`#1C211E`), warm ivory reading-lamp ink (`#EAE4D7`), luminous jade-pine accent (`#2E9E89` / `#52C9B2`), amber bookmark accent (`#D99438`), and oiled walnut shelf planks (`#3A3228` → `#25201A`).
- **Strictly Zero Purple / Violet / Cold Neon Blue**: All accents stay within botanical pine/jade green and warm ochre/wood hues.

## Typography
- **Headings & Book Covers**: Editorial serif (`Noto Serif SC`, `Songti SC`, Georgia, Android `serif`) for unmistakable printed-book gravitas.
- **Problem Body & UI**: Crisp humanist sans (`OPPO Sans`, `PingFang SC`, system sans) at `15.5px` / `1.76` line-height for fatigue-free long study sessions.
- **Formulas & Technical Metadata**: Classic math serif + monospace (`JetBrains Mono` / `Consolas`).

## Layout & Bookshelf Geometry
- **Shelf Grid**: Responsive tablet bookshelf (`1` column phone, `2` columns portrait tablet, `3` columns landscape tablet).
- **Wooden Shelf Planks**: Drawn beneath every shelf row via `BookshelfPlankDecoration` with top wood bevel highlight, front plank grain face, and downward cast shadow.
- **Book Pop-Out Interaction**: Tapping a hardcover book triggers a crisp `180ms` spring pop-out (`translationY -16dp`, `scale 1.06`, elevated cast shadow, subtle `rotationY` open-cover tilt) right before expanding smoothly into the open workbook page.

## Elevation & Book Materiality
- **Hardcover Book Cards**: Left cloth spine (`16dp`) with subtle hinge crease, inner editorial hairline frame, top-right ribbon bookmark notch, and right-side layered fore-edge page stack (`5dp`).
- **Workbook HTML Pages**: Matte cotton paper sheets with subtle archival micro-grain, left pine-green binding strip on headers, and stacked paper-edge multi-layer drop shadows (zero heavy `backdrop-filter` blur for peak 120Hz stylus smoothness).

## Do's and Don'ts
- **Do** sync system Day/Night at Frame-0 (`#121513` Night / `#EDE5D6` Day) so opening a book never flashes white or dark.
- **Do** keep `clipChildren="false"` on bookshelf containers so popping books never clip against shelf bounds.
- **Don't** mutate original workbook HTML files on disk or enable `desynchronized: true` on Android WebView canvases.
- **Don't** reintroduce frosted glass blur, neon glow orbs, or purple/indigo accents.
