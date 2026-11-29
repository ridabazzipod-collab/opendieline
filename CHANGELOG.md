# Changelog

## 0.4.0

- New mailer box: a roll-over hinged lid (FEFCO 0427 style) with double side walls, corner
  flaps, a front tuck, lid side flaps and locking tabs that go through slots in the base.
  It works for any size, in inside, outside or crease-to-crease measures, and has optional
  inner flap, lid flap, front flap and corner flap sizes, one or two locking tabs, and a thumb
  notch or finger slot. The fold check also proves every locking tab sits in its slot.
- The mockup studio and the folded view are now real 3D (three.js): the board has
  thickness, you can orbit, zoom and pan, jump to front, back, left, right, top, bottom and
  three-quarter views, open and close the lid, run a turntable, switch shadows, and save a
  1500, 2500 or 4000 px PNG with a transparent or white background. Browsers without WebGL
  keep the flat renderer.
- The flat blank shows size arrows and a bleed, cut and crease legend.
- `foldPanels` accepts a function so panels can fold by different amounts; panels can be
  marked `through`; `stackLayers` works out which layer of board each flap sits on; templates
  can declare `options`, a `lid` and `dimensions`; `generate` records the board thickness.

## 0.3.1

- Pictures whose dust flaps sit inside narrow side panels, and glue flaps with slanted
  edges, are now read correctly.
- Added a "Front of pack" choice for pictures where the lid is on the front panel.

## 0.3.0

- The mockup studio now reads finished dieline pictures that do not match a built-in
  pack style. It finds the four wall panels, the lid and the glue flap from the outline of a
  PNG with a transparent background, ignores a thin sticker outline, and builds a carton
  from them, so the artwork is placed exactly as designed.
- Added panel lines under the picture to correct any edge, and a choice of which panel
  carries the lid.
- `generate` accepts a template object as well as a template id.

## 0.2.1

- Fixed designs that would not open in previews that block image links.
- Fixed a page error in previews without the Claude save dialog.

## 0.2.0

- Added flat zip pouch and stand-up zip pouch templates, with seals, zipper, tear notches,
  hang hole and bottom gusset.
- Added seal and zipper layers to SVG, PDF and DXF export, and inner cuts for holes.
- Added the mockup studio: place a full dieline design or a front image, turn the box,
  and download a PNG with a transparent or white background.
- Fixed the fold direction so the printed side ends up outside. Fold checks were not
  affected, but artwork would have appeared mirrored.

## 0.1.0

First release.

- Six box styles: reverse tuck end, straight tuck end, sleeve, open tray, mailer box and
  regular slotted carton.
- Panel-based compiler that derives cut and crease lines and rejects invalid blanks.
- 3D fold verification.
- SVG, PDF and DXF export.
- Blank metrics and a simple sheet count.
- Command-line tool and browser playground.
