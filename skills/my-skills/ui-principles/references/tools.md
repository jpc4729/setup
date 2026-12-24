# Tools

Check the current license, version and maintenance before you propose a tool, and say when one is not open source.
An automated pass proves only the rules it covers.

# Checks

axe-core is the engine most checkers wrap. Pa11y with `pa11y-ci` covers a sitemap, and IBM Equal Access is a second engine.
For WCAG 1.4.1, axe has only `link-in-text-block`, so check status chips, chart series and required marks yourself.
Playwright emulates `forcedColors`, `reducedMotion`, `colorScheme` and `contrast`, but not `prefers-reduced-transparency` or zoom.
Color.js computes WCAG 2 and APCA contrast. Do not use `apca-w3`, whose license is All Rights Reserved. Adobe Leonardo builds scales from target ratios, for WCAG 2 only.
colour-science simulates color blindness with the Machado 2009 matrices.
react-doctor sends telemetry unless you pass `--no-telemetry`. Its license needs written permission for use in AI training or resale as a hosted service. Its design hits are predictions.

# Assets

Icons: Material Symbols has variable `wght`, `FILL`, `GRAD` and `opsz` axes. Each Iconify set has its own license. Avoid Remix Icon, not open source since January 2026, and Feather, frozen since May 2024.
Color: Coolors is not open source.
Fonts: Fontsource and Google Fonts have a license for each family.
Behavior: Zag.js and Ark UI cover several frameworks. Avoid Shopify Polaris, licensed for Shopify integrations only and archived. Material Web is in maintenance mode and Melt UI is quiet.
Guidance: the licenses of GOV.UK, USWDS, Carbon and Spectrum never cover marks, logos or brand fonts.
