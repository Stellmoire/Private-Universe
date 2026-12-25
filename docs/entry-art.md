# Optional Silver Light artwork for Phones and dossiers

The app starts with the existing background when the pack is missing or fails verification. Keep all four files outside Git and outside the Docker build context. This package contains only decorative backgrounds, no character art or text.

1. In a local checkout extract the supplied archive at the repository root. Verify the four files in private/entry against server/entry-art.mjs. The service checks every digest at startup.
2. For containers, mount the private/entry directory read-only at /app/private/entry, readable by the existing service UID. Keep this mount separate from the data volume. Recreate the service during an approved release. No additional public web root or origin is needed.
3. Check that the configured proxy forwards same-origin range requests. A signed-in reader should see motion on Phones and in dossiers without a playback reset. Rotating to portrait selects the mobile asset. Check both workspaces, scrolling, card taps, dossier, reduced motion and backgrounding in Telegram on Android and iOS.
4. To roll back the optional visuals, remove only the artwork mount and restart. The ordinary Phones screen and media store are independent of these files.

For local verification run npm run test:browser with the pack installed. Without the pack the focused CI test uses a synthetic opt-in and empty video response to exercise layout and fallback.

## Mist edition

The loader accepts the original Silver Light set or a complete Mist set. Mixed sets are rejected. Deploy the updated code before replacing the artwork. Use the same private mount and restart after changing the files. Roll back by restoring all four previous files and restarting.

Mist uses a 16-second loop at 24 fps with a matching first-frame still for each orientation. The viewport crops the edges proportionally. A mouse can shift the layer by up to 1.1% of the viewport in each direction. Touch input, reduced motion and data saver do not drive this effect.
