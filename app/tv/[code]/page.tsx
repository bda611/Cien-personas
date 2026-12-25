import { Tv } from '@/components/Tv';
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  return <Tv code={(await params).code.toUpperCase()} />;
}
