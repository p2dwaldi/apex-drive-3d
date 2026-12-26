# CREDITS BIOMES — Honda NSX VTEC

Alle unten aufgefuehrten Biome-Umgebungs-Assets stammen von [Poly Haven](https://polyhaven.com/) und stehen unter der Lizenz **CC0 1.0 Universal** (Public Domain). Die Quellenangaben dienen der vollstaendigen Nachvollziehbarkeit.

Heruntergeladen am 2026-12-26 ueber die offizielle Poly-Haven-API (`https://api.polyhaven.com/files/<slug>`), 1K-Aufloesung.

## HDRIs (1K Radiance `.hdr`, 1024x512)

| Biom | Lokale Datei | Poly-Haven-Slug | Name | Groesse | Lizenz | Quelle |
|---|---|---|---|---|---|---|
| desert | `public/textures/biomes/desert/sky_desert.hdr` | `goegap` | Goegap | 1329.6 KB | CC0 1.0 | https://polyhaven.com/a/goegap |
| jungle | `public/textures/biomes/jungle/sky_jungle.hdr` | `blue_lagoon` | Blue Lagoon | 1522.5 KB | CC0 1.0 | https://polyhaven.com/a/blue_lagoon |
| arctic | `public/textures/biomes/arctic/sky_arctic.hdr` | `dikhololo_night` | Dikhololo Night | 1704.2 KB | CC0 1.0 | https://polyhaven.com/a/dikhololo_night |

## PBR-Texturen (1024x1024 JPEG)

glTF-Packing: `*_diff.jpg` = Diffuse/Albedo (sRGB), `*_nor.jpg` = OpenGL Normal (`nor_gl`), `*_arm.jpg` = AO (R) / Roughness (G) / Metalness (B).

| Biom | Lokale Dateien | Poly-Haven-Slug | Name | Groessen (diff / nor / arm) | Lizenz | Quelle |
|---|---|---|---|---|---|---|
| desert | `desert/redrock_diff.jpg`, `desert/redrock_nor.jpg`, `desert/redrock_arm.jpg` | `rock_face_03` | Rock Face 03 | 905 KB / 1120 KB / 775 KB | CC0 1.0 | https://polyhaven.com/a/rock_face_03 |
| desert | `desert/sand_diff.jpg`, `desert/sand_nor.jpg`, `desert/sand_arm.jpg` | `coast_sand_01` | Coast Sand 01 | 938 KB / 1120 KB / 647 KB | CC0 1.0 | https://polyhaven.com/a/coast_sand_01 |
| desert | `desert/asphalt_diff.jpg`, `desert/asphalt_nor.jpg`, `desert/asphalt_arm.jpg` | `asphalt_04` | Asphalt 04 | 859 KB / 963 KB / 542 KB | CC0 1.0 | https://polyhaven.com/a/asphalt_04 |
| jungle | `jungle/asphalt_diff.jpg`, `jungle/asphalt_nor.jpg`, `jungle/asphalt_arm.jpg` | `asphalt_01` | Asphalt 01 | 722 KB / 1208 KB / 1061 KB | CC0 1.0 | https://polyhaven.com/a/asphalt_01 |
| jungle | `jungle/rock_diff.jpg`, `jungle/rock_nor.jpg`, `jungle/rock_arm.jpg` | `mossy_rock` | Mossy Rock | 1098 KB / 972 KB / 905 KB | CC0 1.0 | https://polyhaven.com/a/mossy_rock |
| jungle | `jungle/ground_diff.jpg`, `jungle/ground_nor.jpg`, `jungle/ground_arm.jpg` | `forest_leaves_02` | Forest Leaves 02 | 428 KB / 564 KB / 307 KB | CC0 1.0 | https://polyhaven.com/a/forest_leaves_02 |
| arctic | `arctic/asphalt_diff.jpg`, `arctic/asphalt_nor.jpg`, `arctic/asphalt_arm.jpg` | `asphalt_snow` | Asphalt Snow | 1280 KB / 1293 KB / 718 KB | CC0 1.0 | https://polyhaven.com/a/asphalt_snow |
| arctic | `arctic/rock_diff.jpg`, `arctic/rock_nor.jpg`, `arctic/rock_arm.jpg` | `cliff_side` | Cliff Side | 840 KB / 984 KB / 538 KB | CC0 1.0 | https://polyhaven.com/a/cliff_side |
| arctic | `arctic/snow_diff.jpg`, `arctic/snow_nor.jpg`, `arctic/snow_arm.jpg` | `snow_02` | Snow 02 | 318 KB / 1057 KB / 86 KB | CC0 1.0 | https://polyhaven.com/a/snow_02 |

## Geometrie & Shader

Alle 3D-Terrain-, Strassen-, Fels-, Vegetations-, Eis- und Polarlicht-Geometrien in `src/world/desertWorld.ts`, `src/world/jungleWorld.ts` und `src/world/arcticWorld.ts` sind eigenstaendige Eigenentwicklungen ohne Markenlogos oder fremde Assets.
