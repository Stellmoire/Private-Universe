# Desktop phone gallery
Owner issue #162. Branch ui/desktop-phone-gallery.
The gallery now uses three columns from 900px and four from 1200px.
The entry overlay fades toward both edges. Source artwork is external.
Chromium synthetic fixture passed at 390, 899, 900, 1199, 1200 and 1920px
(columns and no horizontal overflow). Entry art unit test passed.
Live visual acceptance pending.

Aligned the masthead with the picker, styled the role label and selected
workspace, and added portrait focus and hover treatments. No private assets.
Chromium passed all four entry-art browser tests with synthetic data,
including column counts at 320, 393, 844, 1024 and 1440px.
