import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { getAppUser } from '@/lib/app-user';

// Define protected routes
const isAdminRoute = createRouteMatcher(['/admin(.*)']);
const isOrganizerRoute = createRouteMatcher(['/organizer(.*)']);
const isCheckinRoute = createRouteMatcher(['/checkin(.*)']);
const isLoginRoute = createRouteMatcher(['/login']);
const isSSOCallback = createRouteMatcher(['/sso-callback']);
const isApiRoute = createRouteMatcher(['/api(.*)']);
const isUnauthorizedRoute = createRouteMatcher(['/unauthorized']);

// Roles allowed to access check-in page
const CHECKIN_ALLOWED_ROLES = ['ADMIN', 'ORGANIZER', 'ORGANISER', 'SCANNER'];

export default clerkMiddleware(async (auth, request) => {
    const { userId } = await auth();

    // Recheck roles on /unauthorized so newly authorized users can recover.
    if (isSSOCallback(request) || isApiRoute(request)) {
        return NextResponse.next();
    }

    // If not logged in and trying to access protected routes
    if (!userId) {
        if (isAdminRoute(request) || isOrganizerRoute(request) || isCheckinRoute(request)) {
            return NextResponse.redirect(new URL('/login', request.url));
        }
        return NextResponse.next();
    }

    if (!isAdminRoute(request) && !isOrganizerRoute(request) && !isCheckinRoute(request) && !isLoginRoute(request) && !isUnauthorizedRoute(request)) return NextResponse.next();

    // Fetch current application permissions
    // Default role is now 'UNAUTHORIZED' instead of 'SCANNER'
    let role = 'UNAUTHORIZED';
    try {
        role = (await getAppUser(userId)).role;
    } catch (error) {
        console.error('Failed to resolve application access:', error);
        return new NextResponse('Sign-in is temporarily unavailable. Please retry.', { status: 503 });
    }

    // If unauthorized, redirect to unauthorized page (unless already there)
    if (role === 'UNAUTHORIZED') {
        if (!isUnauthorizedRoute(request)) {
            return NextResponse.redirect(new URL('/unauthorized', request.url));
        }
        return NextResponse.next();
    }

    // If logged in and on login/unauthorized page, redirect to dashboard
    if (isLoginRoute(request) || isUnauthorizedRoute(request)) {
        if (role === 'ADMIN') return NextResponse.redirect(new URL('/admin', request.url));
        if (role === 'ORGANIZER' || role === 'ORGANISER') return NextResponse.redirect(new URL('/organizer', request.url));
        if (role === 'SCANNER') return NextResponse.redirect(new URL('/checkin', request.url));
        return NextResponse.redirect(new URL('/unauthorized', request.url));
    }

    // Role-based access control
    if (isAdminRoute(request)) {
        if (role !== 'ADMIN') {
            if (role === 'ORGANIZER' || role === 'ORGANISER') {
                return NextResponse.redirect(new URL('/organizer', request.url));
            }
            if (role === 'SCANNER') {
                return NextResponse.redirect(new URL('/checkin', request.url));
            }
            return NextResponse.redirect(new URL('/unauthorized', request.url));
        }
    }

    if (isOrganizerRoute(request)) {
        if (role !== 'ADMIN' && role !== 'ORGANIZER' && role !== 'ORGANISER') {
            if (role === 'SCANNER') {
                return NextResponse.redirect(new URL('/checkin', request.url));
            }
            return NextResponse.redirect(new URL('/unauthorized', request.url));
        }
    }

    // Check-in route - ONLY admin, organizer, and scanner can access
    if (isCheckinRoute(request)) {
        if (!CHECKIN_ALLOWED_ROLES.includes(role)) {
            return NextResponse.redirect(new URL('/unauthorized', request.url));
        }
    }

    // Add role header for client-side use
    const response = NextResponse.next();
    response.headers.set('x-user-role', role);
    return response;
});

export const config = {
    matcher: [
        // Skip Next.js internals and static files
        '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
        // Always run for API routes
        '/(api|trpc)(.*)',
        '/__clerk/:path*',
    ],
};
