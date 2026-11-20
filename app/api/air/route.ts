import { NextResponse } from 'next/server';
import { nearestStation } from '../../../lib/waqi';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const lat = Number(searchParams.get('lat'));
  const lon = Number(searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return NextResponse.json({ error: 'bad coords' }, { status: 400 });
  }
  const station = await nearestStation(lat, lon);
  if (!station) return new NextResponse(null, { status: 204 });
  return NextResponse.json(station);
}
