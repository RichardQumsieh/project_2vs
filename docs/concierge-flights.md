# Concierge flights: Duffel and Travelpayouts (Aviasales)

Sophia and Oscar show flight option cards through `search_booking_options`. The backend picks a flight provider in this order:

1. **Duffel** when `DUFFEL_API_TOKEN` is set. Live offers; approving an option creates a Duffel hold order.
2. **Travelpayouts / Aviasales** when `DUFFEL_API_TOKEN` is empty and `TRAVELPAYOUTS_TOKEN` is set. Uses the free Aviasales **Data API** (`GET /aviasales/v3/prices_for_dates`, header `X-Access-Token`), which returns cached prices found by Aviasales users in roughly the last 48 hours. The real-time Flight Search API is not used (it requires 50,000 MAU).
3. **Generic deep links** (Google Flights, Booking.com Flights, Skyscanner) when neither token is set, or when the configured provider errors or returns nothing and no later provider can help.

## Travelpayouts behaviour

- City or airport names (English or Arabic) are resolved to IATA codes with the public Aviasales autocomplete API (`autocomplete.travelpayouts.com/places2`). Three-letter codes are used as-is.
- Each card shows the airline (name looked up from the public `api.travelpayouts.com/data/en/airlines.json` list), departure date and time, stops, duration, and the cached price labelled "from".
- If the exact date has no cached fares, the search widens to that month and labels the nearest cached dates. If nothing is cached at all, one card opens the live Aviasales search for the route and date.
- **Book** opens the Aviasales search results for that route and date in the in-app browser, with `marker=<TRAVELPAYOUTS_MARKER>` when the marker is set. The user sees live prices and books and pays on Aviasales. There is no in-app payment and no confirmation code for these flights.
- Cards say the prices are recent, not live, and that the final price is shown on Aviasales (English and Arabic).

## Environment variables

Set these in `backend/.env` on the server (never commit real values):

```
TRAVELPAYOUTS_TOKEN=<your Travelpayouts API token>
TRAVELPAYOUTS_MARKER=<your Travelpayouts partner ID / marker>
TRAVELPAYOUTS_PROJECT_ID=<optional Travelpayouts project ID (trs)>
```

- `TRAVELPAYOUTS_TOKEN`: Travelpayouts account, **Profile**, **API token** section.
- `TRAVELPAYOUTS_MARKER`: your partner ID, shown in the Travelpayouts dashboard (bottom-left corner of the account, or in Profile). Join the Aviasales affiliate program in the dashboard so bookings through your links earn commission.
- `TRAVELPAYOUTS_PROJECT_ID` (optional): your Travelpayouts project ID (`trs`, shown in your Travelpayouts Projects list). When set alongside the token and marker, Sophia converts Aviasales URLs through the Travelpayouts partner-links API (`POST https://api.travelpayouts.com/links/v1/create`) and caches the resulting tracked partner links. When omitted (or if the API errors), Sophia falls back to direct Aviasales search links with `?marker=`.

After adding them, recreate the backend container with the normal deploy command so it reads the new env.
