import ws from 'k6/ws';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const WS_URL = __ENV.WS_URL || 'ws://127.0.0.1:4099/ws';
const TARGET_VUS = Number(__ENV.TARGET_VUS || 1000);
const HOLD_SEC = Number(__ENV.HOLD_SEC || 25);

const snapshotsReceived = new Counter('blip_snapshots_received');
const deltasReceived = new Counter('blip_deltas_received');
const wsConnectMs = new Trend('blip_ws_connect_ms');

export const options = {
  scenarios: {
    fanout: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: Math.round(TARGET_VUS * 0.25) },
        { duration: '10s', target: TARGET_VUS },
        { duration: `${HOLD_SEC}s`, target: TARGET_VUS },
        { duration: '5s', target: 0 },
      ],
      gracefulRampDown: '5s',
    },
  },
  thresholds: {
    checks: ['rate>0.99'],
    blip_ws_connect_ms: ['p(95)<2000'],
  },
};

export default function () {
  const start = Date.now();
  let gotSnapshot = false;

  const res = ws.connect(
    WS_URL,
    { headers: { Origin: 'http://localhost:3000' } },
    function (socket) {
      socket.on('open', function () {
        wsConnectMs.add(Date.now() - start);
      });

      socket.on('message', function (raw) {
        try {
          const msg = JSON.parse(raw);
          if (msg.t === 'snap') {
            gotSnapshot = true;
            snapshotsReceived.add(1);
          } else if (msg.t === 'd') {
            deltasReceived.add(1);
          } else if (msg.t === 'ping') {
            socket.send(JSON.stringify({ t: 'pong', ts: Date.now() }));
          }
        } catch {
          // ignore malformed frames
        }
      });

      socket.setTimeout(function () {
        socket.close();
      }, HOLD_SEC * 1000);
    },
  );

  check(res, {
    'ws upgraded (101)': (r) => r && r.status === 101,
    'received initial snapshot': () => gotSnapshot,
  });
}
