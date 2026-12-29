// #16 — Explicit bounded sizes for already-buffered media paths.
// Larger Telegram Local Bot API objects require a streaming implementation;
// raising these caps alone would risk the 1 GiB production memory budget.
export const MAX_VIDEO_BYTES = 32 * 1024 * 1024;
export const MAX_NATIVE_BINARY_BYTES = MAX_VIDEO_BYTES;
