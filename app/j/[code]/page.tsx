import { Room } from '@/components/Room';
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  return <Room code={(await params).code.toUpperCase()} />;
}
