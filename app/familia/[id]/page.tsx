import type { Metadata } from 'next';
import { Family } from '@/components/Family';
export const metadata: Metadata = { referrer: 'no-referrer' }; // the address is the key to this page
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Family id={(await params).id} />;
}
