import './globals.css';
import Stats from './stats';
export const metadata = { title: 'Pocketmar', description: 'Pickpockets against police in the most crowded railway station in India.' };
export const viewport = { width: 'device-width', initialScale: 1 };
export default function Layout({ children }) { return <html lang="en"><body>{children}<Stats /></body></html>; }
