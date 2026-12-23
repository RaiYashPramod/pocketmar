'use client';
import { Analytics } from '@vercel/analytics/next';
// ?game=CODE is the key to a private game, so the address is sent without its query
const beforeSend = event => { const url = new URL(event.url); url.search = ''; return { ...event, url: url.toString() }; };
export default function Stats() { return <Analytics beforeSend={beforeSend} />; }
