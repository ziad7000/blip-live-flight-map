import { StatusDashboard } from '@/features/insights/StatusDashboard';

export const metadata = {
  title: 'Hub Status & Telemetry',
  description:
    'Live engineering telemetry from Blip WebSocket fan-out hub: connected viewers, upstream source health, broadcast latency, and delta wire compression.',
};

export default function StatusPage() {
  return <StatusDashboard />;
}
