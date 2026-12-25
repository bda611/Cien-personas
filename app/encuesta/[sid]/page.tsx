import { Survey } from '@/components/Survey';
export default async function Page({ params }: { params: Promise<{ sid: string }> }) {
  return <Survey sid={(await params).sid} />;
}
