# Server (WordPress)

Copies of the distributor API that runs on the WordPress site. The live files are in
the site's child theme and are loaded from its `functions.php`:

| File | Upload to | What it is |
|---|---|---|
| `function_distributor_app_api.php` | `wp-content/themes/astra-child/` | REST API `dist/v1` and the `wp_dist_*` tables (created / upgraded automatically on the next request after an upload, see `DIST_DB_VERSION`) |
| `function_distributor_reset.php` | `wp-content/themes/astra-child/` | WP admin → Users → Distributor Reset (removes test data; keeps branches, logins and items) |

All times the API records are Pakistan time (`Asia/Karachi`); set
`define('DIST_TIMEZONE', '…')` in `wp-config.php` for another timezone.
