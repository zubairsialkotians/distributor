# Distributor

One app for every distributor company (sold as a monthly subscription). The
login decides what the user sees:

| Role | Created by | Can |
|---|---|---|
| `distributor_superadmin` (Head Office) | You, in WP admin | Add/disable branches and their admin logins; see stock, orders, sales, profit/loss, credits, expenses and assets across all branches, filtered by branch, category, item and dates |
| `distributor_branch_admin` | Head office, in the app | Add suppliers; manage categories, items, stock; confirm/deliver/cancel orders; shops and credit; collections, expenses, assets; reports |
| `distributor_supplier` | Branch admin, in the app | Add shops; book orders (branch admin is notified instantly); collect payments; see their own orders, collections, expenses and sales |

Server: `dailylifegoods/wp-content/themes/astra-child/function_distributor_app_api.php`
(REST namespace `dist/v1`, tables `wp_dist_*`). It is separate from the POS apps —
no shared tables, roles, tokens or routes.

## How the data works

- **Catalogue** (categories, items, prices) is shared by the whole company, so head
  office can compare one item across branches. **Stock** is kept per branch.
- **Orders**: supplier books → `pending` → branch admin **confirms** (stock is
  deducted, item cost is snapshotted for profit, shop's credit goes up) →
  `delivered`. Confirming fails if a branch doesn't have enough stock. Cancelling a
  confirmed order puts the stock back.
- **Shop credit** = confirmed/delivered order totals − payments collected.
- **Sales/profit** count confirmed + delivered orders, dated by confirmation.
  Net profit = sales − cost of goods − expenses.

## Adding a distributor (WP admin)

1. Users → Add New → role **Distributor Superadmin**, with the email and password
   they will log in with.
2. Edit that user → **Distributor App** section: company name, currency symbol,
   subscription (Active/Suspended), **Paid until** date, max branches (0 = unlimited).
3. Users → **Distributors** lists every company with branch/supplier counts and
   subscription state.

When the subscription is suspended or past its paid-until date, the company's
head office, branch admins and suppliers are all blocked at login (and signed out
on their next request).

## Run

```bash
cp .env.example .env   # already done once
npm install
npx expo start
```

## Configuration (`.env`)

| Variable | Purpose |
|---|---|
| `EXPO_PUBLIC_APP_NAME` | Name shown in the app |
| `EXPO_PUBLIC_API_BASE` | Backend URL (WordPress site with the dist/v1 API) |
| `APP_NAME` / `APP_SLUG` / `APP_BUNDLE_ID` | Native app identity |
| `EAS_PROJECT_ID` / `GOOGLE_SERVICES_FILE` | Push notifications |

## Push notifications

Branch admins get a push for every new order, supplier cancellation and supplier
payment; suppliers get one when their order is confirmed/delivered/cancelled.
Order screens also refresh every 20–30 s while open.

One-time setup (same as the other apps):

1. `npx eas init` → copy the project id into `EAS_PROJECT_ID`.
2. Firebase: add an Android app with package `APP_BUNDLE_ID`, download its
   `google-services.json` into this folder.
3. `npx eas credentials -p android` → Google Service Account → FCM V1.
4. Remote push only works in EAS/dev builds, not Expo Go on Android.
