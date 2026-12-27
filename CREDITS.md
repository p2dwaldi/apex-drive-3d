# CREDITS — Hyper-Real VTEC Driving Experience

All environment assets below are from [Poly Haven](https://polyhaven.com/) and are released under **CC0 1.0 Universal** (public domain). Attribution is recorded here for provenance; CC0 does not require attribution.

Downloaded 2026-12-26 via `https://api.polyhaven.com/files/<id>`, 1K resolution.

## HDRIs (1K Radiance `.hdr`, 1024x512)

| World / Biome | Local file | Poly Haven ID | Name | License | Source |
|---|---|---|---|---|---|
| Swiss | `public/textures/sky_evening.hdr` | `kiara_8_sunset` | Kiara 8 Sunset | CC0 1.0 | https://polyhaven.com/a/kiara_8_sunset |
| Swiss | `public/textures/sky_day.hdr` | `alps_field` | Alps Field | CC0 1.0 | https://polyhaven.com/a/alps_field |
| Desert | `public/textures/biomes/desert/sky_desert.hdr` | `goegap` | Goegap | CC0 1.0 | https://polyhaven.com/a/goegap |
| Jungle | `public/textures/biomes/jungle/sky_jungle.hdr` | `blue_lagoon` | Blue Lagoon | CC0 1.0 | https://polyhaven.com/a/blue_lagoon |
| Arctic | `public/textures/biomes/arctic/sky_arctic.hdr` | `dikhololo_night` | Dikhololo Night | CC0 1.0 | https://polyhaven.com/a/dikhololo_night |

## Scanned PBR Textures (1024x1024 JPEG)

glTF-style packing: `*_diff.jpg` = diffuse/albedo (sRGB), `*_nor.jpg` = OpenGL normal (`nor_gl`), `*_arm.jpg` = AO (R) / Roughness (G) / Metalness (B).

| World / Biome | Local files | Poly Haven ID | Name | License | Source |
|---|---|---|---|---|---|
| Swiss | `asphalt_diff.jpg`, `asphalt_nor.jpg`, `asphalt_arm.jpg` | `asphalt_02` | Asphalt 02 | CC0 1.0 | https://polyhaven.com/a/asphalt_02 |
| Swiss | `grass_diff.jpg`, `grass_nor.jpg`, `grass_arm.jpg` | `leafy_grass` | Leafy Grass | CC0 1.0 | https://polyhaven.com/a/leafy_grass |
| Swiss | `plaster_diff.jpg`, `plaster_nor.jpg`, `plaster_arm.jpg` | `painted_plaster_wall` | Painted Plaster Wall | CC0 1.0 | https://polyhaven.com/a/painted_plaster_wall |
| Swiss | `roof_diff.jpg`, `roof_nor.jpg`, `roof_arm.jpg` | `clay_roof_tiles_02` | Clay Roof Tiles 02 | CC0 1.0 | https://polyhaven.com/a/clay_roof_tiles_02 |
| Desert | `biomes/desert/redrock_{diff,nor,arm}.jpg` | `rock_face_03` | Rock Face 03 | CC0 1.0 | https://polyhaven.com/a/rock_face_03 |
| Desert | `biomes/desert/sand_{diff,nor,arm}.jpg` | `coast_sand_01` | Coast Sand 01 | CC0 1.0 | https://polyhaven.com/a/coast_sand_01 |
| Desert | `biomes/desert/asphalt_{diff,nor,arm}.jpg` | `asphalt_04` | Asphalt 04 | CC0 1.0 | https://polyhaven.com/a/asphalt_04 |
| Jungle | `biomes/jungle/asphalt_{diff,nor,arm}.jpg` | `asphalt_01` | Asphalt 01 | CC0 1.0 | https://polyhaven.com/a/asphalt_01 |
| Jungle | `biomes/jungle/rock_{diff,nor,arm}.jpg` | `mossy_rock` | Mossy Rock | CC0 1.0 | https://polyhaven.com/a/mossy_rock |
| Jungle | `biomes/jungle/ground_{diff,nor,arm}.jpg` | `forest_leaves_02` | Forest Leaves 02 | CC0 1.0 | https://polyhaven.com/a/forest_leaves_02 |
| Arctic | `biomes/arctic/asphalt_{diff,nor,arm}.jpg` | `asphalt_snow` | Asphalt Snow | CC0 1.0 | https://polyhaven.com/a/asphalt_snow |
| Arctic | `biomes/arctic/rock_{diff,nor,arm}.jpg` | `cliff_side` | Cliff Side | CC0 1.0 | https://polyhaven.com/a/cliff_side |
| Arctic | `biomes/arctic/snow_{diff,nor,arm}.jpg` | `snow_02` | Snow 02 | CC0 1.0 | https://polyhaven.com/a/snow_02 |
| Foldline Ridge | `foldline/gravel_{diff,nor,arm}.jpg` | `gravel_road` | Gravel Road | CC0 1.0 | https://polyhaven.com/a/gravel_road |

## Procedural Vehicles, Rally Kit & World Geometry

All 3D vehicle models (`apex_na2_coupe.glb`, `apex_ek9_hatch.glb`, `apex_sport_22_coupe.glb`, `aether_vortex_x1.glb`), rally wheels (`rally_wheel_stollen.glb`, `rally_wheel_spikes.glb`), and procedural terrain/architecture/flora/shader geometries are original assets created specifically for this project without brand logos or third-party meshes.

## NVIDIA SimReady Props (CC-BY-4.0)

The roadside / pit-lane props below are derived from the public dataset [nvidia/simready-assets](https://huggingface.co/datasets/nvidia/simready-assets) and are licensed under **Creative Commons Attribution 4.0 International (CC-BY-4.0)**. They were converted from OpenUSD to game-ready GLB (decimated, 512x512 textures, baked glTF occlusion).

| Local file | Asset name | Dataset path | License |
|---|---|---|---|
| public/models/simready_barrier.glb | barrier_wall_plastic_orange_a03 | nvidia/simready-assets/barrier_wall_plastic_orange_a03 | CC-BY-4.0 |
| public/models/simready_cone.glb | construction_trafficCone_29inch_a01 | nvidia/simready-assets/construction_trafficCone_29inch_a01 | CC-BY-4.0 |
| public/models/simready_barrel.glb | drum_steel_a01 | nvidia/simready-assets/drum_steel_a01 | CC-BY-4.0 |
| public/models/simready_crate.glb | storage_crate_wooden_a01 | nvidia/simready-assets/storage_crate_wooden_a01 | CC-BY-4.0 |

Attribution: NVIDIA SimReady Assets, https://huggingface.co/datasets/nvidia/simready-assets, CC-BY-4.0.

## Original Volumetric Trees

public/models/tree_alpine_spruce_aaa.glb and public/models/tree_pacific_redwood_aaa.glb are original procedural assets created for this project (no third-party meshes).

## Atmospheric Scattering & Volumetric Cloud Lighting Reference
- **Tailfin** by Felix Yang (https://github.com/felixpy/tailfin) — **MIT License**. Referenced for physical Cobalt-to-Golden-Horizon atmospheric scattering, sunlit volumetric cloud shading, and low warm grazing sunlight + cool slate-blue shadow calibration.

## Space Planet Equirectangular Textures (Kepler-9 · Outer Space)
- **Solar System Scope** (https://www.solarsystemscope.com/textures/) — **Creative Commons Attribution 4.0 International (CC-BY-4.0)**.
  - `public/textures/space/kepler9_gas_giant_1k.jpg` (derived from `2k_saturn.jpg`, downscaled to 1024×512)
  - `public/textures/space/kepler9_rocky_moon_1k.jpg` (derived from `2k_moon.jpg`, downscaled to 1024×512)

## ASTRALIS Marble PBR Surface Maps
- **Poly Haven** (`marble_01`, https://polyhaven.com/a/marble_01) — **CC0 1.0 Universal (Public Domain)**.
  - `public/textures/astralis/marble_diff.jpg`, `marble_nor.jpg`, `marble_arm.jpg`

## Poly Haven CC0 Models & Swiss Cliff Texture (Apex Drive Schweiz / Foldline Ridge props)

The roadside, paddock and cliff props below are from [Poly Haven](https://polyhaven.com/) and are released under **CC0 1.0 Universal**. They were converted to game-ready GLB (decimated to <= 2500 tris where needed, 512x512 textures, baked glTF occlusion, transmission 0).

| Local file | Poly Haven ID | Name | License | Source |
|---|---|---|---|---|
| public/models/ph_rock_07_cc0.glb | `rock_07` | Rock 07 | CC0 1.0 | https://polyhaven.com/a/rock_07 |
| public/models/ph_rock_09_cc0.glb | `rock_09` | Rock 09 | CC0 1.0 | https://polyhaven.com/a/rock_09 |
| public/models/ph_barrel_03_cc0.glb | `barrel_03` | Barrel 03 | CC0 1.0 | https://polyhaven.com/a/barrel_03 |
| public/models/ph_painted_wooden_bench_cc0.glb | `painted_wooden_bench` | Painted Wooden Bench | CC0 1.0 | https://polyhaven.com/a/painted_wooden_bench |
| public/textures/swiss_cliff_{diff,nor,arm}.jpg | `rock_face_03` | Rock Face 03 | CC0 1.0 | https://polyhaven.com/a/rock_face_03 |
| public/textures/cosmic_basalt_{diff,nor,arm}.jpg | `dark_rock_02` | Dark Rock 02 | CC0 1.0 | https://polyhaven.com/a/dark_rock_02 |
| public/textures/astralis_marble_{diff,nor,arm}.jpg | `marble_01` | Marble 01 | CC0 1.0 | https://polyhaven.com/a/marble_01 |

`boulder_01` was downloaded for evaluation but not shipped: collapse decimation stalled at about 26k tris, above the 2500 tris budget.

## Planet & Ring Textures (Kepler-9)

| Local file | Source | License |
|---|---|---|
| public/textures/cosmic/planet_saturn.jpg | Solar System Scope, 2k Saturn (2048x1024), via Wikimedia Commons mirror | CC-BY-4.0 |
| public/textures/cosmic/planet_jupiter.jpg | Solar System Scope, 2k Jupiter (2048x1024), via Wikimedia Commons mirror | CC-BY-4.0 |
| public/textures/cosmic/planet_mars.jpg | Solar System Scope, 2k Mars (2048x1024), via Wikimedia Commons mirror | CC-BY-4.0 |
| public/textures/cosmic/saturn_ring_alpha.png | Solar System Scope, 2k Saturn ring alpha (2048x125, RGBA), via Wikimedia Commons mirror | CC-BY-4.0 |
| public/textures/cosmic/planet_moon.jpg | NASA Scientific Visualization Studio, LRO LROC WAC color mosaic (1024x512) | NASA / public domain |

Attribution: Solar System Scope textures, https://www.solarsystemscope.com/textures/, CC-BY-4.0. Moon map: NASA's Scientific Visualization Studio / LRO LROC, public domain.

Note: `planet_mars.jpg` is the unmodified source map. Its north polar cap contains a pale no-data strip from the source mosaic.

| public/models/prop_bob_lit_tower_aaa.glb | Bndrwe/bob (MIT, https://github.com/bndrwe/bob) 1.3.2 - Hero-Turm mit mat("windows"), Fassaden aus bob-Renders gebacken | MIT |
