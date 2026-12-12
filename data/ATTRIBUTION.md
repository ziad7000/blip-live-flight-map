# Data & Static Asset Attribution

Blip does not invent or fabricate live aircraft data. All static reference datasets and live feeds are attributed below and used in compliance with their terms:

| Asset / Source | Usage in Blip | License / Terms | Link |
| --- | --- | --- | --- |
| **adsb.lol** | Live ADS-B positions (primary/failover) | ODbL v1.0 (attribution required) | https://www.adsb.lol |
| **adsb.fi** | Live ADS-B positions (primary/failover) | Non-commercial open data (attribution required, 1 req/s limit) | https://adsb.fi |
| **airplanes.live** | Live ADS-B positions (optional failover adapter) | Non-commercial open data (1 req/s limit) | https://airplanes.live |
| **OpenSky Network** | Last-resort bounding-box fallback | CC BY-NC-SA 4.0 (credit-limited) | https://opensky-network.org |
| **adsbdb.com** | Transient callsign-to-route enrichment (in-memory TTL cache only; never persisted permanently or bulk-exported) | Non-commercial public API; rolling 60s rate limits | https://www.adsbdb.com |
| **OpenFreeMap / OpenMapTiles / OpenStreetMap** | Base vector map tiles | OpenFreeMap © OpenMapTiles, Data from OpenStreetMap (ODbL) | https://openfreemap.org |
| **OurAirports** | Airport coordinates, elevations, runway headings (`data/airports.json`) | Public Domain | https://ourairports.com |
| **OpenFlights / ICAO** | ICAO 3-letter airline prefix lookup (`data/airlines.json`) | ODbL / Public reference | https://openflights.org |
| **Natural Earth** | Generalized Egypt boundary outline (`data/egypt-boundary.geojson`) | Public Domain | https://www.naturalearthdata.com |
