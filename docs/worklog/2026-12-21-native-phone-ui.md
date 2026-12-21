# Native phone interface · Issue #6

Base 6132d9a0c076e7771af870182b73c2f895cd80b9. Approved graphite design direction, implemented directly in existing app. Additive SQLite migration for author-managed appearance and photo-link favorites; aggregate gallery respects album ACL. No real photos, names or private design materials committed. All media view shows visible album links; no additional copies of original bytes. Lock screen is fictional navigation, not a second security boundary. Existing account/session checks remain authoritative. Wallpaper and avatar references use protected same-phone gallery photos; hidden references are omitted for readers. Other planned apps remain disabled. Added album covers/counts, collapsible upload/date controls, filmstrip and viewer actions. Prior suite initially failed because local temporary backup directory was inside checkout, correctly denied; rerun outside checkout passes. Live rollout separate from source tests.

Separate lock-screen and home-screen wallpaper references, with independent author actions and the same album ACL. No actual wallpaper assets committed.

Request native fullscreen on opening a fictional phone where Telegram 8.0+ supports it; preserve expanded fallback and safe-area margins. Native device acceptance remains required.
