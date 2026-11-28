'use client';
import { useEffect, useState } from 'react';
export default function TicketSurvey({ eventId, ticketId, token }: { eventId: string; ticketId: string; token: string }) {
  const [survey, setSurvey] = useState<any>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => { const controller = new AbortController(); fetch(`/api/events/${encodeURIComponent(eventId)}/survey`, { signal: controller.signal, cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(setSurvey).catch(() => {}); return () => controller.abort(); }, [eventId]);
  if (!survey) return null;
  return <section className="my-6 space-y-3 rounded-xl border p-5"><h2 className="text-xl font-bold">{survey.title}</h2>{survey.questions.map((q: any) => <label className="block" key={q.id}>{q.label}<textarea className="mt-1 block w-full rounded border p-2 text-black" maxLength={2000} value={answers[q.id] || ''} onChange={e => setAnswers(prev => ({ ...prev, [q.id]: e.target.value }))} /></label>)}<button className="rounded bg-yellow-300 px-4 py-2 text-black" disabled={sending} onClick={async () => { setSending(true); try { const response = await fetch(`/api/events/${encodeURIComponent(eventId)}/survey`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticketId, token, answers }) }); const data = await response.json(); setMessage(response.ok ? 'Thank you. Your feedback was saved.' : data.error || 'Unable to save feedback'); } catch { setMessage('Unable to save feedback. Please retry.'); } finally { setSending(false); } }}>Send feedback</button><p role="status">{message}</p></section>;
}
