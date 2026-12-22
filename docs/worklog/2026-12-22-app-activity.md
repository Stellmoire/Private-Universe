# Application activity and Tact read progress (#41)

Plan: general app activity summary and reusable launcher badges; durable per-viewer/per-phone message acknowledgements; preserve existing photo receipts and ACL. Unimplemented apps do not show fabricated data. Synthetic tests only.

Implemented: common activity endpoint, launcher/dock/library and entry badges, per-chat counts, visible message read acknowledgements scoped by authenticated viewer and fictional phone. Receipt batches are atomic, bounded, and ACL/membership checked. Old and backdated messages remain independent of story date. No push or fake counts for planned apps. Local unit/API tests 62/62 passed; hosted browser CI pending.

Owner refinement: activity indicators inherit the current graphite/velvet/champagne/gunmetal theme (silver, dusty rose, champagne, steel blue), with matching dark outlines and legible dark numerals. Selector cards inherit their individual theme. Preserve the newer main launcher/home editor; no changes to character-specific runtime configuration. Add browser coverage for all four palettes across launcher, library, chat and gallery.
