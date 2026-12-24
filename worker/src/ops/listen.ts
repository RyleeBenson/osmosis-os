// OSS edition stub: managed speech transcription is part of OSMOSIS Cloud.
import { Hono } from 'hono';
export const listen = new Hono<any>();
listen.all('*', c => c.json({ error: 'Audio/video transcription is part of OSMOSIS Cloud.' }, 403));
