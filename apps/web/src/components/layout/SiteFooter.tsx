import Link from 'next/link';

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-display)' }}>
            Blip · Live Airspace Radar for Egypt, Eastern Med & MENA
          </strong>
          <span>
            Map tiles by{' '}
            <a href="https://openfreemap.org" target="_blank" rel="noreferrer">
              OpenFreeMap
            </a>{' '}
            ©{' '}
            <a href="https://openmaptiles.org" target="_blank" rel="noreferrer">
              OpenMapTiles
            </a>
            , data from{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
              OpenStreetMap
            </a>
            . Live ADS-B positions from{' '}
            <a href="https://adsb.fi" target="_blank" rel="noreferrer">
              adsb.fi
            </a>
            ,{' '}
            <a href="https://www.adsb.lol" target="_blank" rel="noreferrer">
              adsb.lol
            </a>{' '}
            (ODbL), and{' '}
            <a href="https://opensky-network.org" target="_blank" rel="noreferrer">
              OpenSky Network
            </a>
            . Transient route lookups via{' '}
            <a href="https://www.adsbdb.com" target="_blank" rel="noreferrer">
              adsbdb.com
            </a>
            . Airport & airline tables derived from OurAirports and OpenFlights.
          </span>
        </div>

        <div className="footer-links">
          <Link href="/explore">Explorer</Link>
          <Link href="/airport/IST">Istanbul (IST)</Link>
          <Link href="/airport/ATH">Athens (ATH)</Link>
          <Link href="/airport/DXB">Dubai (DXB)</Link>
          <Link href="/airport/CAI">Cairo (CAI)</Link>
          <Link href="/status">Hub Status</Link>
          <a
            href="https://github.com/ziad7000/blip-live-flight-map"
            target="_blank"
            rel="noreferrer"
          >
            GitHub
          </a>
        </div>
      </div>
    </footer>
  );
}
