'use client';
import { useEffect, useState } from 'react';
import { useToast } from '@/components/Toaster';
export default function ReviewModeration() {
  const [items, setItems] = useState<any[]>([]);
  const [refresh, setRefresh] = useState(0);
  const { showToast } = useToast();
  useEffect(() => { const controller = new AbortController(); fetch('/api/admin/reviews', { signal: controller.signal, cache: 'no-store' }).then(async r => { if (!r.ok) throw Error('Unable to load moderation queue'); return r.json(); }).then(setItems).catch(error => { if (!controller.signal.aborted) showToast(error.message, 'error'); }); return () => controller.abort(); }, [refresh, showToast]);
  async function moderate(id: string, action: string) { try { const response = await fetch('/api/admin/reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action }) }); if (!response.ok) throw Error('Moderation was not saved'); setRefresh(n => n + 1); } catch (error) { showToast(error instanceof Error ? error.message : 'Moderation was not saved', 'error'); } }
  return <section className="my-6 space-y-3 rounded-xl border p-5"><h2 className="text-xl font-bold">Review moderation</h2>{items.length === 0 && <p>No reviews to moderate.</p>}{items.map(review => <div key={review.id} className="space-y-2 border-b py-3"><p><strong>{review.userName}</strong> · {review.rating}/5 · {review.approved ? 'Published' : 'Pending / hidden'}</p><p>{review.comment}</p><div className="flex gap-4"><button onClick={() => moderate(review.id, 'approve')}>Approve</button><button onClick={() => moderate(review.id, 'hide')}>Hide</button><button onClick={() => moderate(review.id, 'delete')}>Delete</button></div></div>)}</section>;
}
