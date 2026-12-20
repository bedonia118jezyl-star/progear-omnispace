# ProGear frontend visual assets

| File | Use | Source and rights |
|---|---|---|
| `progear-home-hero.webp` | Customer homepage and staff sign-in backdrop | AI-generated original artwork; no third-party source or attribution required.
| `activity-editorial-grid.png` | Customer activity cards: running, basketball, football, and strength training | AI-generated original 2×2 editorial photo sheet; cropped with CSS per activity; no third-party source or attribution required.
| `department-sports-equipment.webp` | Sports Equipment department card | Cropped from AI-generated original sports retail contact sheet.
| `department-sports-apparel.webp` | Sports Apparel department card | Cropped from AI-generated original sports retail contact sheet.
| `department-sports-footwear.webp` | Sports Footwear department card | Cropped from AI-generated original sports retail contact sheet.
| `department-fitness-training.webp` | Fitness & Training department card | Cropped from AI-generated original sports retail contact sheet.
| `department-balls-games-accessories.webp` | Balls & Games Accessories department card | Cropped from AI-generated original sports retail contact sheet.
| `department-protective-gear.webp` | Protective Gear department card | Dedicated panel from an AI-generated protective-equipment photo pair.
| `department-sports-bags-accessories.webp` | Sports Bags & Accessories department card | Cropped from AI-generated original sports retail contact sheet.
| `department-camping-outdoor-gear.webp` | Camping & Outdoor Gear department card | Dedicated panel from an AI-generated outdoor-camping photo pair.
| `progear-mark.svg` | Customer header and footer brand mark | Original vector artwork authored for this project.
| `product-image-placeholder.svg` | Missing product-image fallback | Original vector artwork authored for this project.
| `empty-catalog.svg`, `empty-search.svg` | Catalog empty-state illustrations | Original vector artwork authored for this project.
| `src/app/icon.svg` | Browser favicon | Original ProGear monogram vector.

Department photographs are optimized WebP and remain editorial category imagery.

## Product image coverage
All 203 active staging-catalog products (IDs 4–206) have a distinct optimized WebP at `public/images/<original-slug>.webp`. Restored the exact original 203 Git blobs from prior image release `3d5aa49e213d4b08b7a73270efe5fb617a7d5474` / `fix/managerial-dashboard-access` without regeneration. The `src/components/ProductArtwork.tsx` allowlist resolves immutable product slugs and stable staging IDs for partial payloads. A nonempty manually uploaded `image_url` always takes precedence, with the original local artwork as a fallback if the uploaded URL fails.

## Activity image coverage
All 48 dedicated `public/images/activity-*.webp` assets from release `e7b1fa1` are preserved unchanged. Product and activity imagery remain separate mappings. No database product records or storage policies are changed by this restoration.
