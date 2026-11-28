'use client';
import { useEffect, useState } from 'react';
import { useToast } from '@/components/Toaster';

type Event = { id: string; name: string };
export default function EngagementManager({ events }: { events: Event[] }) {
  const [eventId, setEventId] = useState('');
  const [data, setData] = useState<any>(null);
  const [title, setTitle] = useState('Event feedback');
  const [questions, setQuestions] = useState('What worked well?\nWhat could we improve?');
  const [isActive, setIsActive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const { showToast } = useToast();
  useEffect(() => {
    if (!eventId) return;
    const controller = new AbortController();
    fetch(`/api/admin/engagement?eventId=${encodeURIComponent(eventId)}`, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      const value = await response.json(); if (!response.ok) throw Error(value.error);
      setData(value); setTitle(value.survey?.title || 'Event feedback'); setQuestions(value.survey?.questions?.map((q: any) => q.label).join('\n') || 'What worked well?\nWhat could we improve?'); setIsActive(value.survey?.isActive || false);
    }).catch(error => { if (!controller.signal.aborted) showToast(error.message || 'Unable to load engagement', 'error'); });
    return () => controller.abort();
  }, [eventId, refresh, showToast]);
  async function save(body: object) {
    setSaving(true);
    try {
      const response = await fetch('/api/admin/engagement', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId, ...body }) });
      const result = await response.json(); if (!response.ok) throw Error(result.error);
      showToast('Saved', 'success'); setRefresh(value => value + 1);
    } catch (error) { showToast(error instanceof Error ? error.message : 'Not saved', 'error'); }
    finally { setSaving(false); }
  }
  return <section className="space-y-5 rounded-2xl border p-6">
    <h2 className="text-xl font-bold">Waitlist and feedback</h2>
    <select aria-label="Engagement event" className="rounded border p-3 text-black" value={eventId} onChange={e => { setData(null); setEventId(e.target.value); }}><option value="">Select an event</option>{events.map(event => <option key={event.id} value={event.id}>{event.name}</option>)}</select>
    {eventId && data && <>
      <h3 className="font-bold">Waitlist ({data.waitlist.length})</h3>
      <p className="text-sm">Joining the waitlist does not reserve inventory or send an email.</p>
      {data.waitlist.map((entry: any) => <div key={entry.id} className="flex flex-wrap gap-3 border-b py-3"><span>{entry.name} · {entry.email} · {entry.status}</span><button disabled={saving} onClick={() => save({ action: 'waitlist', id: entry.id, status: 'contacted' })}>Mark contacted</button><button disabled={saving} onClick={() => save({ action: 'waitlist', id: entry.id, status: 'removed' })}>Remove</button></div>)}
      <h3 className="font-bold">Feedback survey</h3>
      <input aria-label="Survey title" className="block w-full rounded border p-3 text-black" value={title} onChange={e => setTitle(e.target.value)} />
      <textarea aria-label="Questions, one per line" className="block w-full rounded border p-3 text-black" rows={5} value={questions} onChange={e => setQuestions(e.target.value)} />
      <label className="flex gap-2"><input type="checkbox" checked={isActive} onChange={e => setIsActive(e.target.checked)} />Accept responses from ticket holders</label>
      <button disabled={saving} className="rounded bg-yellow-300 px-4 py-2 text-black" onClick={() => save({ action: 'survey', title, isActive, questions: questions.split('\n').map(label => label.trim()).filter(Boolean).map((label, index) => ({ id: `q${index + 1}`, label })) })}>{saving ? 'Saving…' : 'Save survey'}</button>
      <h3 className="font-bold">Responses ({data.responses.length})</h3>
      {data.responses.map((response: any) => <div key={response.id} className="border-b py-3">{Object.entries(response.answers).map(([id, answer]) => <p key={id}><strong>{response.questionSnapshot?.find((q: any) => q.id === id)?.label || id}:</strong> {String(answer)}</p>)}</div>)}
    </>}
  </section>;
}
