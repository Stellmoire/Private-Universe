# Frames video — #58

Base 413aebd6c2e3da2006c206f2483aa9d0a8951f2c. Branch feat/58-frames-video.

Scope: bounded MP4 H.264/AAC playback, metadata and first-frame validation, private poster, byte-range authorization and storage/backup reuse. Existing 16 MiB ingress limit; no runtime configuration or real media. Video excluded from appearance assignments. Synthetic regression validates truncated input, range/ACL, dedup, trash, restore and backup.

Implementation uses FFmpeg/ffprobe with subprocess timeouts, one concurrent inspection, restricted input format and protocols, private temporary files. Docker package adds FFmpeg from Debian security-supported repositories; CI checks executables. Full-file decode, large uploads, production deployment and real WebView/relay acceptance are not claimed. Local command-level synthetic ffprobe/ffmpeg smoke passed; full exact-head CI pending.

Follow-up adds actual headless Chromium MP4 upload/playback and an isolated non-root, network-none container media probe smoke. No acceptance result asserted until CI completes.
