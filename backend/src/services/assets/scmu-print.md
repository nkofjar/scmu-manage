# SCMU print artwork

`scmu-print.png` is a print-only monochrome conversion of the confirmed artwork in `frontend/public/scmu-logo.svg`. Inspection found that the SVG is an image wrapper containing an embedded JPEG, not vector path lettering. No letters or emblem paths were reconstructed or retyped.

Conversion uses the SVG's existing `viewBox="388 36 760 900"` crop from the embedded 1536 × 1024 JPEG. Each cropped source pixel is black when `max(red, green, blue) > 50`, otherwise white, with full opacity. This preserves the supplied emblem and `PT. SCMU` lettering as foreground while replacing its black background with white. PNG output is 760 × 900 pixels. The PDF renderer displays it at 32 points high on every page, independent of paper color and saved company spelling.

Original frontend artwork and historical stored PDF bytes are not modified. The renderer has no old-artwork fallback or compatibility version.
