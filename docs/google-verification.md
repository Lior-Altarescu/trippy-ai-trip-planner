# Google OAuth review for Trippy

## Brand review

Open [Branding](https://console.cloud.google.com/auth/branding) in the project containing Trippy’s Google OAuth client. Check the support address, developer contacts, [homepage](https://trippy-ai-trip-planner.vercel.app/) and [privacy policy](https://trippy-ai-trip-planner.vercel.app/privacy.html). Check the authorized domains for both the frontend and the Supabase OAuth callback. Verify ownership in [Search Console](https://search.google.com/search-console/) using a project owner or editor account. If Google flags a provider-owned domain, resolve that with the provider or use an owned domain before submission.

Check [Verification Center](https://console.cloud.google.com/auth/verification). Submit branding for review if prompted and publish the approved branding before requesting sensitive scope review.

## Data access justification

For `https://www.googleapis.com/auth/calendar.events.owned`

> Trippy lets users copy a saved travel itinerary to their existing primary Google Calendar. Only when a user chooses Connect and Export does Trippy request Calendar permission. After approval, the browser calls events.insert on the primary calendar for each stop, sending its title, location, start and end times, destination time zone and a stable event ID for safe retries. Read-only access cannot create events, and access limited to app-created calendars cannot write to the user's existing primary calendar. Trippy does not need access to shared calendars. Trippy does not read existing events, update or delete them, or send Calendar data to AI services. The browser uses the access token in memory for this one-time copy. There is no background sync.

## Unlisted YouTube demonstration

Use a dedicated demo account with a clean calendar and sample itinerary. Record in English. Keep credentials, tokens and unrelated personal information off screen.

1. Show the public homepage, privacy link, Google sign-in and a saved trip with its dates and stops.
2. Click Export to Calendar, show the one-time copy explanation and choose Connect and Export.
3. Show Google's account selection, app identity and full permissions in English. Expand the permission details and approve.
4. Show Trippy completing the export and closing the dialog. Open Google Calendar and show the matching dates, titles, locations and times. Account for any difference between calendar and destination time zones.
5. Upload as unlisted and provide the link and scope justification in Verification Center. Check the requested scope list against the live OAuth flow before submitting.

Google’s [brand requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification) and [sensitive scope review](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) describe the review process.
