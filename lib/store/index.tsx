'use client';

/**
 * Store contexts.
 *
 * State is split into multiple independent React contexts to avoid global
 * re-renders. Each sub-context can be consumed directly via its dedicated
 * hook (useEventsContext, useTicketsContext, etc.) for better performance.
 *
 * The legacy `useApp()` hook is preserved as a façade that combines the
 * sub-contexts, so existing 19+ consumer files keep working without changes.
 */

import {
    createContext,
    useContext,
    useState,
    useEffect,
    useCallback,
    useMemo,
    useRef,
    ReactNode,
} from 'react';
import { useAuth } from '@clerk/nextjs';
import { useToast } from '@/components/Toaster';
import type {
    Event,
    Ticket,
    Review,
    TeamMember,
    SiteSettings,
    Festival,
    PromoCode,
} from './types';
import {
    DEFAULT_EVENTS,
    DEFAULT_TICKETS,
    DEFAULT_REVIEWS,
    DEFAULT_TEAM_MEMBERS,
    DEFAULT_FESTIVALS,
    DEFAULT_PROMO_CODES,
    DEFAULT_SITE_SETTINGS,
} from './defaults';

// ---------------------------------------------------------------------------
// Re-exports for backwards compatibility: components import types and helpers
// from '@/lib/store' the same way they always have.
// ---------------------------------------------------------------------------
export * from './types';
export { DEFAULT_SITE_SETTINGS, CATEGORY_COLORS, DEFAULT_THEME } from './defaults';
export type { TeamRole } from './types';

import type { TeamRole as _TeamRole } from './types';

export const ROLE_PERMISSIONS: Record<_TeamRole, {
    label: string;
    description: string;
    color: string;
    permissions: {
        canManageEvents: boolean;
        canManageTickets: boolean;
        canViewAnalytics: boolean;
        canManageTeam: boolean;
        canManageSettings: boolean;
        canScanTickets: boolean;
        canManageFinancials: boolean;
    };
}> = {
    admin: {
        label: 'Admin',
        description: 'Full access to all features',
        color: 'text-red-400',
        permissions: {
            canManageEvents: true,
            canManageTickets: true,
            canViewAnalytics: true,
            canManageTeam: true,
            canManageSettings: true,
            canScanTickets: true,
            canManageFinancials: true,
        },
    },
    manager: {
        label: 'Manager',
        description: 'Manage events, view analytics, manage tickets',
        color: 'text-purple-400',
        permissions: {
            canManageEvents: true,
            canManageTickets: true,
            canViewAnalytics: true,
            canManageTeam: false,
            canManageSettings: false,
            canScanTickets: true,
            canManageFinancials: false,
        },
    },
    staff: {
        label: 'Staff',
        description: 'View events, manage attendees',
        color: 'text-blue-400',
        permissions: {
            canManageEvents: false,
            canManageTickets: true,
            canViewAnalytics: false,
            canManageTeam: false,
            canManageSettings: false,
            canScanTickets: true,
            canManageFinancials: false,
        },
    },
    scanner: {
        label: 'Scanner',
        description: 'Check-in attendees only',
        color: 'text-green-400',
        permissions: {
            canManageEvents: false,
            canManageTickets: false,
            canViewAnalytics: false,
            canManageTeam: false,
            canManageSettings: false,
            canScanTickets: true,
            canManageFinancials: false,
        },
    },
};

// ---------------------------------------------------------------------------
// Split contexts. New code can import these directly for narrow subscriptions.
// ---------------------------------------------------------------------------

interface EventsContextValue {
    events: Event[];
    isLoading: boolean;
    setEvents: (e: Event[]) => void;
    addEvent: (e: Event) => Promise<boolean>;
    updateEvent: (id: string, data: Partial<Event>) => Promise<void>;
    deleteEvent: (id: string) => Promise<void>;
    duplicateEvent: (id: string) => Promise<void>;
}

const EventsContext = createContext<EventsContextValue | null>(null);
export const useEventsContext = () => {
    const ctx = useContext(EventsContext);
    if (!ctx) throw new Error('useEventsContext must be used within AppProvider');
    return ctx;
};

interface TicketsContextValue {
    tickets: Ticket[];
    setTickets: (t: Ticket[]) => void;
    addTicket: (t: Ticket) => void;
    updateTicket: (id: string, data: Partial<Ticket>) => void;
    deleteTicket: (id: string) => void;
}

const TicketsContext = createContext<TicketsContextValue | null>(null);
export const useTicketsContext = () => {
    const ctx = useContext(TicketsContext);
    if (!ctx) throw new Error('useTicketsContext must be used within AppProvider');
    return ctx;
};

interface TeamContextValue {
    teamMembers: TeamMember[];
    setTeamMembers: (m: TeamMember[]) => void;
    addTeamMember: (m: TeamMember) => void;
    updateTeamMember: (id: string, data: Partial<TeamMember>) => void;
    removeTeamMember: (id: string) => void;
}

const TeamContext = createContext<TeamContextValue | null>(null);
export const useTeamContext = () => {
    const ctx = useContext(TeamContext);
    if (!ctx) throw new Error('useTeamContext must be used within AppProvider');
    return ctx;
};

interface SiteContextValue {
    siteSettings: SiteSettings;
    updateSiteSettings: (data: Partial<SiteSettings>) => Promise<boolean>;
}

const SiteContext = createContext<SiteContextValue | null>(null);
export const useSiteContext = () => {
    const ctx = useContext(SiteContext);
    if (!ctx) throw new Error('useSiteContext must be used within AppProvider');
    return ctx;
};

interface FestivalsContextValue {
    festivals: Festival[];
    addFestival: (f: Festival) => Promise<boolean>;
    updateFestival: (id: string, data: Partial<Festival>) => Promise<boolean>;
    deleteFestival: (id: string) => Promise<boolean>;
}

const FestivalsContext = createContext<FestivalsContextValue | null>(null);
export const useFestivalsContext = () => {
    const ctx = useContext(FestivalsContext);
    if (!ctx) throw new Error('useFestivalsContext must be used within AppProvider');
    return ctx;
};

interface PromoContextValue {
    promoCodes: PromoCode[];
    addPromoCode: (c: PromoCode) => Promise<boolean>;
    updatePromoCode: (id: string, data: Partial<PromoCode>) => Promise<boolean>;
    deletePromoCode: (id: string) => Promise<boolean>;
    validatePromoCode: (code: string, eventId: string) => PromoCode | null;
}

const PromoContext = createContext<PromoContextValue | null>(null);
export const usePromoContext = () => {
    const ctx = useContext(PromoContext);
    if (!ctx) throw new Error('usePromoContext must be used within AppProvider');
    return ctx;
};

interface ReviewsContextValue {
    reviews: Review[];
    addReview: (r: Review) => Promise<void>;
}

const ReviewsContext = createContext<ReviewsContextValue | null>(null);
export const useReviewsContext = () => {
    const ctx = useContext(ReviewsContext);
    if (!ctx) throw new Error('useReviewsContext must be used within AppProvider');
    return ctx;
};

// ---------------------------------------------------------------------------
// AppProvider
// ---------------------------------------------------------------------------

export function AppProvider({ children }: { children: ReactNode }) {
    // Independent state slices. Updating one slice will not re-render
    // components that only subscribe to a different slice.
    const { userId, isLoaded: clerkLoaded } = useAuth();
    const [events, setEvents] = useState<Event[]>(DEFAULT_EVENTS);
    const [isLoading, setIsLoading] = useState(true);
    const [tickets, setTickets] = useState<Ticket[]>(DEFAULT_TICKETS);
    const [reviews, setReviews] = useState<Review[]>(DEFAULT_REVIEWS);
    const [teamMembers, setTeamMembers] = useState<TeamMember[]>(DEFAULT_TEAM_MEMBERS);
    const [siteSettings, setSiteSettings] = useState<SiteSettings>(DEFAULT_SITE_SETTINGS);
    const [festivals, setFestivals] = useState<Festival[]>(DEFAULT_FESTIVALS);
    const [promoCodes, setPromoCodes] = useState<PromoCode[]>(DEFAULT_PROMO_CODES);
    const { showToast } = useToast();
    const settingsWrites = useRef<Promise<unknown>>(Promise.resolve());

    // -----------------------------------------------------------------------
    // Bootstrap: load all data from the server in one go.
    // -----------------------------------------------------------------------
    useEffect(() => {
        if (!clerkLoaded) return;
        const loadAll = async () => {
            const tasks: Array<Promise<void>> = [];

            tasks.push(
                fetch('/api/events')
                    .then(r => r.ok ? r.json() : [])
                    .then((data: Event[]) => setEvents(Array.isArray(data) ? data : []))
                    .catch(err => console.error('Failed to load events', err))
            );

            tasks.push(
                fetch('/api/admin/tickets')
                    .then(r => r.ok ? r.json() : [])
                    .then((data: Ticket[]) => setTickets(Array.isArray(data) ? data : []))
                    .catch(err => console.error('Failed to load tickets', err))
            );

            tasks.push(
                fetch('/api/reviews')
                    .then(r => r.ok ? r.json() : [])
                    .then((data: Review[]) => setReviews(Array.isArray(data) ? data : []))
                    .catch(err => console.error('Failed to load reviews', err))
            );

            tasks.push(
                fetch('/api/admin/promo-codes')
                    .then(r => r.ok ? r.json() : [])
                    .then((data: PromoCode[]) => setPromoCodes(Array.isArray(data) ? data : []))
                    .catch(err => console.error('Failed to load promo codes', err))
            );

            tasks.push(
                fetch('/api/admin/clerk-users')
                    .then(r => r.ok ? r.json() : null)
                    .then(data => setTeamMembers((data?.items || []).filter((user: any) => ['ADMIN', 'ORGANIZER', 'SCANNER'].includes(user.role)).map((user: any) => ({ id: user.id, name: user.name, email: user.email, role: user.role === 'ADMIN' ? 'admin' : user.role === 'ORGANIZER' ? 'manager' : 'scanner', eventIds: user.assignedEventIds || [], createdAt: user.createdAt }))))
                    .catch(() => setTeamMembers([]))
            );
            tasks.push(
                fetch('/api/settings')
                    .then(r => r.ok ? r.json() : null)
                    .then((data: any) => {
                        if (!data) return;
                        if (data.siteSettings) {
                            setSiteSettings({ ...DEFAULT_SITE_SETTINGS, ...data.siteSettings });
                            if (data.siteSettings.festivals) setFestivals(data.siteSettings.festivals);
                            if (data.siteSettings.teamMembers) setTeamMembers(data.siteSettings.teamMembers);
                        } else {
                            setSiteSettings({ ...DEFAULT_SITE_SETTINGS, ...data });
                        }
                    })
                    .catch(err => console.error('Failed to load settings', err))
            );

            await Promise.all(tasks);
            setIsLoading(false);
        };
        loadAll();
    }, [clerkLoaded, userId]);

    // -----------------------------------------------------------------------
    // Events
    // -----------------------------------------------------------------------
    const addEvent = useCallback(async (event: Event): Promise<boolean> => {
        try {
            const res = await fetch('/api/events', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(event),
            });
            if (res.ok) {
                const newEvent: Event = await res.json();
                setEvents(prev => [newEvent, ...prev]);
                return true;
            }
            const err = await res.json().catch(() => ({}));
            console.error('Failed to add event:', err);
            return false;
        } catch (err) {
            console.error('Failed to add event', err);
            return false;
        }
    }, []);

    const updateEvent = useCallback(async (id: string, data: Partial<Event>) => {
        try {
            const res = await fetch('/api/events', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id, ...data }),
            });
            if (res.ok) {
                const updated: Event = await res.json();
                setEvents(prev => prev.map(e => (e.id === id ? updated : e)));
            }
        } catch (err) {
            console.error('Failed to update event', err);
        }
    }, []);

    const deleteEvent = useCallback(async (id: string) => {
        try {
            const response = await fetch(`/api/events?id=${id}`, { method: 'DELETE' });
            if (!response.ok) throw new Error('Event was not deleted');
            setEvents(prev => prev.filter(e => e.id !== id));
        } catch (err) {
            console.error('Failed to delete event', err);
        }
    }, []);

    const duplicateEvent = useCallback(async (id: string) => {
        const event = events.find(e => e.id === id);
        if (!event) return;
        const newEvent: Event = {
            ...event,
            id: `event-${Date.now()}`,
            name: `${event.name} (Copy)`,
            soldCount: 0,
            isActive: false,
        };
        await addEvent(newEvent);
    }, [events, addEvent]);

    const eventsValue = useMemo<EventsContextValue>(() => ({
        events, isLoading, setEvents, addEvent, updateEvent, deleteEvent, duplicateEvent,
    }), [events, isLoading, addEvent, updateEvent, deleteEvent, duplicateEvent]);

    // -----------------------------------------------------------------------
    // Tickets
    // -----------------------------------------------------------------------
    const addTicket = useCallback((ticket: Ticket) => {
        setTickets(prev => [ticket, ...prev]);
    }, []);

    const updateTicket = useCallback(async (id: string, data: Partial<Ticket>) => {
        const response = await fetch('/api/admin/tickets', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...data }) });
        const result = await response.json();
        if (!response.ok) { showToast(result.error || 'Ticket was not updated', 'error'); return; }
        setTickets(prev => prev.map(t => t.id === id ? result : t));
    }, [showToast]);
    const deleteTicket = useCallback(async (id: string) => {
        const response = await fetch(`/api/admin/tickets?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
        const result = await response.json();
        if (!response.ok) { showToast(result.error || 'Ticket was not cancelled', 'error'); return; }
        setTickets(prev => prev.map(t => t.id === id ? result : t));
    }, [showToast]);

    const ticketsValue = useMemo<TicketsContextValue>(() => ({
        tickets, setTickets, addTicket, updateTicket, deleteTicket,
    }), [tickets, addTicket, updateTicket, deleteTicket]);

    // -----------------------------------------------------------------------
    // Team
    // -----------------------------------------------------------------------
    const saveTeamMember = useCallback(async (member: TeamMember) => {
        const response = await fetch('/api/admin/clerk-users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: member.email, name: member.name, role: member.role === 'admin' ? 'ADMIN' : member.role === 'manager' ? 'ORGANIZER' : 'SCANNER', assignedEventIds: member.eventIds }) });
        const result = await response.json();
        if (!response.ok) { showToast(result.error || 'Team changes were not saved', 'error'); return; }
        const list = await fetch('/api/admin/clerk-users').then(r => r.json());
        setTeamMembers((list.items || []).filter((user: any) => ['ADMIN', 'ORGANIZER', 'SCANNER'].includes(user.role)).map((user: any) => ({ id: user.id, name: user.name, email: user.email, role: user.role === 'ADMIN' ? 'admin' : user.role === 'ORGANIZER' ? 'manager' : 'scanner', eventIds: user.assignedEventIds || [], createdAt: user.createdAt })));
        showToast(result.message || 'Team saved', 'success');
    }, [showToast]);
    const addTeamMember = saveTeamMember;
    const updateTeamMember = useCallback(async (id: string, data: Partial<TeamMember>) => { const member = teamMembers.find(m => m.id === id); if (member) await saveTeamMember({ ...member, ...data }); }, [teamMembers, saveTeamMember]);
    const removeTeamMember = useCallback(async (id: string) => {
        const response = await fetch(`/api/admin/clerk-users?userId=${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!response.ok) { showToast('Team member was not removed', 'error'); return; }
        setTeamMembers(prev => prev.filter(m => m.id !== id));
    }, [showToast]);

    const teamValue = useMemo<TeamContextValue>(() => ({
        teamMembers, setTeamMembers, addTeamMember, updateTeamMember, removeTeamMember,
    }), [teamMembers, addTeamMember, updateTeamMember, removeTeamMember]);

    // -----------------------------------------------------------------------
    // Site
    // -----------------------------------------------------------------------
    const updateSiteSettings = useCallback((data: Partial<SiteSettings>): Promise<boolean> => {
        const save = settingsWrites.current.catch(() => undefined).then(async () => {
            try {
                const response = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siteSettings: data }) });
                const result = await response.json();
                if (!response.ok || !result.success) throw new Error(result.error || 'Settings were not saved');
                setSiteSettings(prev => ({ ...prev, ...data }));
                if (data.festivals) setFestivals(data.festivals);
                return true;
            } catch (error) {
                showToast(error instanceof Error ? error.message : 'Settings were not saved', 'error');
                return false;
            }
        });
        settingsWrites.current = save;
        return save;
    }, [showToast]);

    const siteValue = useMemo<SiteContextValue>(() => ({ siteSettings, updateSiteSettings }), [siteSettings, updateSiteSettings]);

    // -----------------------------------------------------------------------
    // Festivals
    // -----------------------------------------------------------------------
    const mutateFestival = useCallback((body: object): Promise<boolean> => {
        const save = settingsWrites.current.catch(() => undefined).then(async () => {
            try {
                const response = await fetch('/api/admin/festivals', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
                const result = await response.json(); if (!response.ok) throw Error(result.error || 'Festival was not saved');
                setFestivals(result.festivals); setSiteSettings(prev => ({ ...prev, festivals: result.festivals })); return true;
            } catch (error) { showToast(error instanceof Error ? error.message : 'Festival was not saved', 'error'); return false; }
        });
        settingsWrites.current = save; return save;
    }, [showToast]);
    const addFestival = useCallback((festival: Festival) => mutateFestival({ action: 'add', festival }), [mutateFestival]);
    const updateFestival = useCallback((id: string, data: Partial<Festival>) => mutateFestival({ action: 'update', id, data }), [mutateFestival]);
    const deleteFestival = useCallback((id: string) => mutateFestival({ action: 'delete', id }), [mutateFestival]);

    const festivalsValue = useMemo<FestivalsContextValue>(() => ({
        festivals, addFestival, updateFestival, deleteFestival,
    }), [festivals, addFestival, updateFestival, deleteFestival]);

    // -----------------------------------------------------------------------
    // Promo codes
    // -----------------------------------------------------------------------
    const mutatePromo = useCallback(async (method: string, value: Partial<PromoCode> & { id?: string }): Promise<boolean> => {
        try {
            const response = await fetch(`/api/admin/promo-codes${method === 'DELETE' ? `?id=${encodeURIComponent(value.id || '')}` : ''}`, { method, headers: { 'Content-Type': 'application/json' }, ...(method === 'DELETE' ? {} : { body: JSON.stringify(value) }) });
            const result = await response.json(); if (!response.ok) throw Error(result.error || 'Promotion was not saved');
            if (method === 'DELETE') setPromoCodes(prev => prev.filter(code => code.id !== value.id));
            else if (method === 'POST') setPromoCodes(prev => [result, ...prev]);
            else setPromoCodes(prev => prev.map(code => code.id === value.id ? result : code));
            return true;
        } catch (error) { showToast(error instanceof Error ? error.message : 'Promotion was not saved', 'error'); return false; }
    }, [showToast]);
    const addPromoCode = useCallback((code: PromoCode) => mutatePromo('POST', code), [mutatePromo]);
    const updatePromoCode = useCallback((id: string, data: Partial<PromoCode>) => mutatePromo('PATCH', { id, ...data }), [mutatePromo]);
    const deletePromoCode = useCallback((id: string) => mutatePromo('DELETE', { id }), [mutatePromo]);

    const validatePromoCode = useCallback((code: string, eventId: string): PromoCode | null => {
        return promoCodes.find(p =>
            p.code.toLowerCase() === code.toLowerCase() &&
            p.isActive &&
            new Date(p.expiresAt) > new Date() &&
            p.usedCount < p.maxUses &&
            (p.eventIds.length === 0 || p.eventIds.includes(eventId))
        ) ?? null;
    }, [promoCodes]);

    const promoValue = useMemo<PromoContextValue>(() => ({
        promoCodes, addPromoCode, updatePromoCode, deletePromoCode, validatePromoCode,
    }), [promoCodes, addPromoCode, updatePromoCode, deletePromoCode, validatePromoCode]);

    // -----------------------------------------------------------------------
    // Reviews
    // -----------------------------------------------------------------------
    const addReview = useCallback(async (review: Review) => {
        try {
            const res = await fetch('/api/reviews', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(review),
            });
            if (res.ok) {
                const newReview: Review = await res.json();
                setReviews(prev => [newReview, ...prev]);
            }
        } catch (err) {
            console.error('Failed to add review', err);
        }
    }, []);

    const reviewsValue = useMemo<ReviewsContextValue>(() => ({ reviews, addReview }), [reviews, addReview]);

    return (
        <EventsContext.Provider value={eventsValue}>
                <TicketsContext.Provider value={ticketsValue}>
                    <TeamContext.Provider value={teamValue}>
                        <SiteContext.Provider value={siteValue}>
                            <FestivalsContext.Provider value={festivalsValue}>
                                <PromoContext.Provider value={promoValue}>
                                                <ReviewsContext.Provider value={reviewsValue}>
                                                    {children}
                                                </ReviewsContext.Provider>
                                </PromoContext.Provider>
                            </FestivalsContext.Provider>
                        </SiteContext.Provider>
                    </TeamContext.Provider>
                </TicketsContext.Provider>
            </EventsContext.Provider>
    );
}

// ---------------------------------------------------------------------------
// Legacy façade: useApp() returns a combined object so existing components
// keep working without modification. New code should prefer the narrower
// `useXxxContext` hooks above to avoid re-renders on unrelated state changes.
// ---------------------------------------------------------------------------

export interface AppContextType {
    events: Event[];
    tickets: Ticket[];
    reviews: Review[];
    teamMembers: TeamMember[];
    siteSettings: SiteSettings;
    festivals: Festival[];
    promoCodes: PromoCode[];
    isLoading: boolean;
    setEvents: (events: Event[]) => void;
    addEvent: (event: Event) => Promise<boolean>;
    updateEvent: (id: string, data: Partial<Event>) => void;
    deleteEvent: (id: string) => void;
    duplicateEvent: (id: string) => void;
    addTicket: (ticket: Ticket) => void;
    updateTicket: (id: string, data: Partial<Ticket>) => void;
    deleteTicket: (id: string) => void;
    addReview: (review: Review) => void;
    addTeamMember: (member: TeamMember) => void;
    updateTeamMember: (id: string, data: Partial<TeamMember>) => void;
    removeTeamMember: (id: string) => void;
    updateSiteSettings: (data: Partial<SiteSettings>) => Promise<boolean>;
    addFestival: (festival: Festival) => Promise<boolean>;
    updateFestival: (id: string, data: Partial<Festival>) => Promise<boolean>;
    deleteFestival: (id: string) => Promise<boolean>;
    addPromoCode: (code: PromoCode) => Promise<boolean>;
    updatePromoCode: (id: string, data: Partial<PromoCode>) => Promise<boolean>;
    deletePromoCode: (id: string) => Promise<boolean>;
    validatePromoCode: (code: string, eventId: string) => PromoCode | null;
    showToast?: (message: string, type: 'success' | 'error') => void;
}

export function useApp(): AppContextType {
    const ev = useEventsContext();
    const tk = useTicketsContext();
    const tm = useTeamContext();
    const st = useSiteContext();
    const fv = useFestivalsContext();
    const pr = usePromoContext();
    const rv = useReviewsContext();

    return {
        events: ev.events,
        tickets: tk.tickets,
        reviews: rv.reviews,
        teamMembers: tm.teamMembers,
        siteSettings: st.siteSettings,
        festivals: fv.festivals,
        promoCodes: pr.promoCodes,
        isLoading: ev.isLoading,
        setEvents: ev.setEvents,
        addEvent: ev.addEvent,
        updateEvent: (id, data) => { void ev.updateEvent(id, data); },
        deleteEvent: (id) => { void ev.deleteEvent(id); },
        duplicateEvent: (id) => { void ev.duplicateEvent(id); },
        addTicket: tk.addTicket,
        updateTicket: tk.updateTicket,
        deleteTicket: tk.deleteTicket,
        addReview: (r) => { void rv.addReview(r); },
        addTeamMember: tm.addTeamMember,
        updateTeamMember: tm.updateTeamMember,
        removeTeamMember: tm.removeTeamMember,
        updateSiteSettings: st.updateSiteSettings,
        addFestival: fv.addFestival,
        updateFestival: fv.updateFestival,
        deleteFestival: fv.deleteFestival,
        addPromoCode: pr.addPromoCode,
        updatePromoCode: pr.updatePromoCode,
        deletePromoCode: pr.deletePromoCode,
        validatePromoCode: pr.validatePromoCode,
        showToast: (msg, type) => console.log(`[Toast ${type}]: ${msg}`),
    };
}
