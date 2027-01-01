# Sample files

Everything here is made up: farmers, plot outlines, photos, recordings and the document. The plot
positions are real places in Guji, so the satellite checks return real results for that
ground. They say nothing about any actual farmer.

| File | What is wrong with it, on purpose |
|---|---|
| `ects-export.csv` | Semicolons, decimal commas, degrees-minutes-seconds, a swapped latitude and longitude, a 6.5 ha plot with one pin, coordinates rounded to two decimals, one location outside Ethiopia, one pin dropped in a town |
| `walked-plots.geojson` | A boundary that crosses itself, one left open, one with latitude and longitude swapped |
| `photo-*.jpg`, `voice-*.ogg` | Placeholder images with GPS data, and synthetic speech |

`npm run demo` loads them into a running server.
