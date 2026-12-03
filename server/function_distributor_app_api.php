<?php
/**
 * Distributor app API (namespace dist/v1).
 *
 * A separate product from the POS apps: own roles, own tables (wp_dist_*), own
 * tokens. Nothing in here reads or writes POS data, and nothing in the POS
 * files depends on this file.
 *
 * Roles
 *   distributor_superadmin   — the company (created in WP admin → Users, subscription set on the profile)
 *   distributor_branch_admin — one per branch, created by the superadmin in the app
 *   distributor_supplier     — order booker / collector, created by a branch admin
 *
 * Data model
 *   Catalogue (categories, items) is shared by the whole company so the superadmin
 *   can compare the same item across branches. An item is for every branch, or only
 *   for the branches head office picks (item_branches); an item a branch admin adds
 *   is for their branch only, and only they (and head office) can change it. Stock, shops, orders, payments,
 *   expenses and assets belong to one branch.
 *
 * Order flow
 *   supplier books → pending (branch admin notified) → admin confirms (stock deducted,
 *   cost snapshotted, shop credit increases) → delivered. Cancelling a confirmed
 *   order puts the stock back.
 *
 * Shops belong to a branch, and are either assigned to one supplier (supplier_id) or
 *   branch-level (supplier_id 0). A supplier sees and works with only their own shops;
 *   branch admins and head office see all, and can (re)assign any shop.
 *
 * Shop credit = opening balance (carried over from other software, set by head office)
 *   + confirmed/delivered order totals − payments collected.
 */

if (!defined('ABSPATH')) exit;

define('DIST_DB_VERSION', '1.14.1'); // 1.1.0: line/order discounts (fixed or %), tax, service charge · 1.2.0: vendors, purchases, vendor payments · 1.3.0: purchase compensation, sales tax, W.H tax, freight · 1.4.0: vendor payment receipts · 1.5.0: item images, order line list_price (discounted-price lines) · 1.5.1: add those columns directly if dbDelta missed them · 1.6.0: supplier routes (weekly / dated) and route stops · 1.7.0: shop opening balance (carried over from other software) · 1.8.0: items limited to chosen branches (item_branches) · 1.9.0: shops assigned to a supplier (suppliers see only theirs) · 1.10.0: vendor opening balance per branch (vendor_openings) · 1.11.0: damaged stock (damages) · 1.12.0: damage out to a vendor (damage_claims, damages.claim_id) · 1.13.0: where damage happened (damages.shop_id, supplier_id) · 1.14.0: attendance · 1.14.1: make sure attendance has every column (phone_ip, device, user_agent)
define('DIST_NS', 'dist/v1');
define('DIST_PER_PAGE', 30);

/* ============================================================
 * ROLES
 * ============================================================ */

function dist_roles() {
    return ['distributor_superadmin', 'distributor_branch_admin', 'distributor_supplier'];
}

add_action('init', function () {
    if (!get_role('distributor_superadmin'))   add_role('distributor_superadmin', 'Distributor Superadmin', ['read' => true]);
    if (!get_role('distributor_branch_admin')) add_role('distributor_branch_admin', 'Distributor Branch Admin', ['read' => true]);
    if (!get_role('distributor_supplier'))     add_role('distributor_supplier', 'Distributor Supplier', ['read' => true]);
});

function dist_user_role($user) {
    if (!$user) return '';
    foreach (dist_roles() as $role) {
        if (in_array($role, (array) $user->roles, true)) return $role;
    }
    return '';
}

// App users never need wp-admin or the admin bar
add_action('admin_init', function () {
    if (wp_doing_ajax() || !is_user_logged_in()) return;
    $user = wp_get_current_user();
    if (dist_user_role($user) && !current_user_can('manage_options')) {
        wp_safe_redirect(home_url());
        exit;
    }
});
add_filter('show_admin_bar', function ($show) {
    return (is_user_logged_in() && dist_user_role(wp_get_current_user())) ? false : $show;
});

/* ============================================================
 * TABLES
 * ============================================================ */

function dist_t($name) {
    global $wpdb;
    return $wpdb->prefix . 'dist_' . $name;
}

add_action('init', 'dist_maybe_install');
function dist_maybe_install() {
    $prev = (string) get_option('dist_db_version');
    if ($prev === DIST_DB_VERSION) return;

    global $wpdb;
    require_once ABSPATH . 'wp-admin/includes/upgrade.php';
    $c = $wpdb->get_charset_collate();

    $sql = [];
    $sql[] = "CREATE TABLE " . dist_t('sessions') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        user_id bigint(20) unsigned NOT NULL,
        token_hash char(64) NOT NULL,
        created_at datetime NOT NULL,
        last_seen datetime NOT NULL,
        PRIMARY KEY  (id),
        UNIQUE KEY token_hash (token_hash),
        KEY user_id (user_id)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('branches') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        name varchar(191) NOT NULL,
        location varchar(255) NOT NULL DEFAULT '',
        phone varchar(50) NOT NULL DEFAULT '',
        status varchar(20) NOT NULL DEFAULT 'active',
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY company_id (company_id)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('categories') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        name varchar(191) NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'active',
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY company_id (company_id)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('items') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        category_id bigint(20) unsigned NOT NULL DEFAULT 0,
        name varchar(191) NOT NULL,
        sku varchar(100) NOT NULL DEFAULT '',
        unit varchar(30) NOT NULL DEFAULT 'pcs',
        cost_price decimal(14,2) NOT NULL DEFAULT 0,
        sale_price decimal(14,2) NOT NULL DEFAULT 0,
        low_stock decimal(14,3) NOT NULL DEFAULT 0,
        status varchar(20) NOT NULL DEFAULT 'active',
        image_id bigint(20) unsigned NOT NULL DEFAULT 0,
        created_at datetime NOT NULL,
        updated_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY company_id (company_id),
        KEY category_id (category_id)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('stock') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        item_id bigint(20) unsigned NOT NULL,
        qty decimal(14,3) NOT NULL DEFAULT 0,
        updated_at datetime NOT NULL,
        PRIMARY KEY  (id),
        UNIQUE KEY branch_item (branch_id,item_id),
        KEY company_id (company_id),
        KEY item_id (item_id)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('stock_moves') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        item_id bigint(20) unsigned NOT NULL,
        qty decimal(14,3) NOT NULL,
        balance decimal(14,3) NOT NULL DEFAULT 0,
        type varchar(20) NOT NULL,
        unit_cost decimal(14,2) NOT NULL DEFAULT 0,
        ref_id bigint(20) unsigned NOT NULL DEFAULT 0,
        note varchar(255) NOT NULL DEFAULT '',
        user_id bigint(20) unsigned NOT NULL DEFAULT 0,
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY branch_item (branch_id,item_id),
        KEY company_id (company_id)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('shops') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        name varchar(191) NOT NULL,
        owner_name varchar(191) NOT NULL DEFAULT '',
        phone varchar(50) NOT NULL DEFAULT '',
        address varchar(255) NOT NULL DEFAULT '',
        area varchar(191) NOT NULL DEFAULT '',
        credit_limit decimal(14,2) NOT NULL DEFAULT 0,
        opening_balance decimal(14,2) NOT NULL DEFAULT 0,
        opening_date date NULL,
        opening_note varchar(255) NOT NULL DEFAULT '',
        opening_by bigint(20) unsigned NOT NULL DEFAULT 0,
        opening_at datetime NULL,
        supplier_id bigint(20) unsigned NOT NULL DEFAULT 0,
        status varchar(20) NOT NULL DEFAULT 'active',
        created_by bigint(20) unsigned NOT NULL DEFAULT 0,
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY branch_id (branch_id),
        KEY company_id (company_id),
        KEY supplier_id (supplier_id)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('orders') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        order_no varchar(40) NOT NULL DEFAULT '',
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        supplier_id bigint(20) unsigned NOT NULL DEFAULT 0,
        shop_id bigint(20) unsigned NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'pending',
        subtotal decimal(14,2) NOT NULL DEFAULT 0,
        items_discount decimal(14,2) NOT NULL DEFAULT 0,
        discount_type varchar(10) NOT NULL DEFAULT 'fixed',
        discount_value decimal(14,2) NOT NULL DEFAULT 0,
        discount decimal(14,2) NOT NULL DEFAULT 0,
        tax_type varchar(10) NOT NULL DEFAULT 'percent',
        tax_value decimal(14,2) NOT NULL DEFAULT 0,
        tax_amount decimal(14,2) NOT NULL DEFAULT 0,
        service_type varchar(10) NOT NULL DEFAULT 'fixed',
        service_value decimal(14,2) NOT NULL DEFAULT 0,
        service_amount decimal(14,2) NOT NULL DEFAULT 0,
        total decimal(14,2) NOT NULL DEFAULT 0,
        cost_total decimal(14,2) NOT NULL DEFAULT 0,
        note text NULL,
        cancel_reason varchar(255) NOT NULL DEFAULT '',
        created_by bigint(20) unsigned NOT NULL DEFAULT 0,
        created_at datetime NOT NULL,
        updated_at datetime NOT NULL,
        confirmed_at datetime NULL,
        confirmed_by bigint(20) unsigned NOT NULL DEFAULT 0,
        delivered_at datetime NULL,
        PRIMARY KEY  (id),
        KEY branch_status (branch_id,status),
        KEY company_id (company_id),
        KEY supplier_id (supplier_id),
        KEY shop_id (shop_id),
        KEY created_at (created_at)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('order_items') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        order_id bigint(20) unsigned NOT NULL,
        item_id bigint(20) unsigned NOT NULL,
        item_name varchar(191) NOT NULL,
        unit varchar(30) NOT NULL DEFAULT '',
        qty decimal(14,3) NOT NULL,
        price decimal(14,2) NOT NULL,
        list_price decimal(14,2) NOT NULL DEFAULT 0,
        gross decimal(14,2) NOT NULL DEFAULT 0,
        discount_type varchar(10) NOT NULL DEFAULT 'fixed',
        discount_value decimal(14,2) NOT NULL DEFAULT 0,
        discount_amount decimal(14,2) NOT NULL DEFAULT 0,
        cost decimal(14,2) NOT NULL DEFAULT 0,
        line_total decimal(14,2) NOT NULL,
        PRIMARY KEY  (id),
        KEY order_id (order_id),
        KEY item_id (item_id)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('payments') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        shop_id bigint(20) unsigned NOT NULL,
        order_id bigint(20) unsigned NOT NULL DEFAULT 0,
        collected_by bigint(20) unsigned NOT NULL DEFAULT 0,
        amount decimal(14,2) NOT NULL,
        method varchar(30) NOT NULL DEFAULT 'cash',
        note varchar(255) NOT NULL DEFAULT '',
        paid_at date NOT NULL,
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY branch_id (branch_id),
        KEY company_id (company_id),
        KEY shop_id (shop_id),
        KEY collected_by (collected_by),
        KEY paid_at (paid_at)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('expenses') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        user_id bigint(20) unsigned NOT NULL DEFAULT 0,
        category varchar(100) NOT NULL DEFAULT 'General',
        amount decimal(14,2) NOT NULL,
        note varchar(255) NOT NULL DEFAULT '',
        expense_date date NOT NULL,
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY branch_id (branch_id),
        KEY company_id (company_id),
        KEY expense_date (expense_date)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('assets') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        name varchar(191) NOT NULL,
        category varchar(100) NOT NULL DEFAULT '',
        quantity decimal(14,3) NOT NULL DEFAULT 1,
        value decimal(14,2) NOT NULL DEFAULT 0,
        purchase_date date NULL,
        assigned_to varchar(191) NOT NULL DEFAULT '',
        note varchar(255) NOT NULL DEFAULT '',
        status varchar(20) NOT NULL DEFAULT 'active',
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY branch_id (branch_id),
        KEY company_id (company_id)
    ) $c;";

    // Vendors: the companies we buy stock from (company-wide, like the catalogue)
    $sql[] = "CREATE TABLE " . dist_t('vendors') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        name varchar(191) NOT NULL,
        email varchar(191) NOT NULL DEFAULT '',
        phone varchar(50) NOT NULL DEFAULT '',
        address varchar(255) NOT NULL DEFAULT '',
        category varchar(191) NOT NULL DEFAULT '',
        status varchar(20) NOT NULL DEFAULT 'active',
        created_by bigint(20) unsigned NOT NULL DEFAULT 0,
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY company_id (company_id)
    ) $c;";

    // Purchases: one vendor invoice received into one branch's stock
    $sql[] = "CREATE TABLE " . dist_t('purchases') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        vendor_id bigint(20) unsigned NOT NULL,
        invoice_no varchar(100) NOT NULL DEFAULT '',
        invoice_date date NOT NULL,
        gross decimal(14,2) NOT NULL DEFAULT 0,
        comp_type varchar(10) NOT NULL DEFAULT 'fixed',
        comp_value decimal(14,2) NOT NULL DEFAULT 0,
        comp_amount decimal(14,2) NOT NULL DEFAULT 0,
        st_percent decimal(6,2) NOT NULL DEFAULT 0,
        st_amount decimal(14,2) NOT NULL DEFAULT 0,
        wht_percent decimal(6,2) NOT NULL DEFAULT 0,
        wht_amount decimal(14,2) NOT NULL DEFAULT 0,
        freight decimal(14,2) NOT NULL DEFAULT 0,
        total decimal(14,2) NOT NULL DEFAULT 0,
        note varchar(255) NOT NULL DEFAULT '',
        created_by bigint(20) unsigned NOT NULL DEFAULT 0,
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY company_id (company_id),
        KEY branch_id (branch_id),
        KEY vendor_id (vendor_id),
        KEY invoice_date (invoice_date)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('purchase_items') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        purchase_id bigint(20) unsigned NOT NULL,
        item_id bigint(20) unsigned NOT NULL,
        item_name varchar(191) NOT NULL,
        sku varchar(100) NOT NULL DEFAULT '',
        unit varchar(30) NOT NULL DEFAULT '',
        qty decimal(14,3) NOT NULL,
        rate decimal(14,2) NOT NULL DEFAULT 0,
        line_total decimal(14,2) NOT NULL DEFAULT 0,
        PRIMARY KEY  (id),
        KEY purchase_id (purchase_id),
        KEY item_id (item_id)
    ) $c;";

    // Money we paid a vendor (at purchase time, with purchase_id, or later against the balance)
    $sql[] = "CREATE TABLE " . dist_t('vendor_payments') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        vendor_id bigint(20) unsigned NOT NULL,
        purchase_id bigint(20) unsigned NOT NULL DEFAULT 0,
        amount decimal(14,2) NOT NULL,
        method varchar(30) NOT NULL DEFAULT 'cash',
        note varchar(255) NOT NULL DEFAULT '',
        paid_at date NOT NULL,
        receipt_id bigint(20) unsigned NOT NULL DEFAULT 0,
        created_by bigint(20) unsigned NOT NULL DEFAULT 0,
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY company_id (company_id),
        KEY branch_id (branch_id),
        KEY vendor_id (vendor_id),
        KEY purchase_id (purchase_id)
    ) $c;";

    // Attendance: one mark per person per day, with the time, internet IP and device
    $sql[] = "CREATE TABLE " . dist_t('attendance') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        user_id bigint(20) unsigned NOT NULL,
        role varchar(40) NOT NULL DEFAULT '',
        att_date date NOT NULL,
        marked_at datetime NOT NULL,
        ip varchar(64) NOT NULL DEFAULT '',
        phone_ip varchar(64) NOT NULL DEFAULT '',
        device varchar(191) NOT NULL DEFAULT '',
        user_agent varchar(255) NOT NULL DEFAULT '',
        PRIMARY KEY  (id),
        UNIQUE KEY user_day (user_id,att_date),
        KEY company_date (company_id,att_date),
        KEY branch_date (branch_id,att_date)
    ) $c;";

    // Damaged stock: taken out of a branch's stock (stock move 'damage'), then either
    // restored to stock (a mistake: move 'damage_return') or disposed of (stays out).
    $sql[] = "CREATE TABLE " . dist_t('damages') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        item_id bigint(20) unsigned NOT NULL,
        qty decimal(14,3) NOT NULL,
        unit_cost decimal(14,2) NOT NULL DEFAULT 0,
        reason varchar(100) NOT NULL DEFAULT '',
        note varchar(255) NOT NULL DEFAULT '',
        damage_date date NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'damaged',
        resolved_by bigint(20) unsigned NOT NULL DEFAULT 0,
        resolved_at datetime NULL,
        resolved_note varchar(255) NOT NULL DEFAULT '',
        claim_id bigint(20) unsigned NOT NULL DEFAULT 0,
        shop_id bigint(20) unsigned NOT NULL DEFAULT 0,
        supplier_id bigint(20) unsigned NOT NULL DEFAULT 0,
        created_by bigint(20) unsigned NOT NULL DEFAULT 0,
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY company_id (company_id),
        KEY claim_id (claim_id),
        KEY branch_item (branch_id,item_id),
        KEY status (status),
        KEY damage_date (damage_date)
    ) $c;";

    // Damage out: damaged items handed to a vendor for their value. settle = cash (the
    // vendor paid us: shown on the vendor sheet, balance unchanged) or deduct (lowers what
    // the branch owes the vendor, like a payment).
    $sql[] = "CREATE TABLE " . dist_t('damage_claims') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        vendor_id bigint(20) unsigned NOT NULL,
        amount decimal(14,2) NOT NULL DEFAULT 0,
        cost_value decimal(14,2) NOT NULL DEFAULT 0,
        settle varchar(10) NOT NULL DEFAULT 'cash',
        claim_date date NOT NULL,
        note varchar(255) NOT NULL DEFAULT '',
        created_by bigint(20) unsigned NOT NULL DEFAULT 0,
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY company_id (company_id),
        KEY vendor_branch (vendor_id,branch_id)
    ) $c;";

    // What a branch owed a vendor in the software used before (head office sets it;
    // negative = advance paid). One row per vendor and branch.
    $sql[] = "CREATE TABLE " . dist_t('vendor_openings') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        vendor_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        amount decimal(14,2) NOT NULL DEFAULT 0,
        as_of date NOT NULL,
        note varchar(255) NOT NULL DEFAULT '',
        set_by bigint(20) unsigned NOT NULL DEFAULT 0,
        set_at datetime NOT NULL,
        PRIMARY KEY  (id),
        UNIQUE KEY vendor_branch (vendor_id,branch_id),
        KEY company_id (company_id)
    ) $c;";

    // Which branches may use an item. No rows = every branch (all items before 1.8.0).
    $sql[] = "CREATE TABLE " . dist_t('item_branches') . " (
        item_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        PRIMARY KEY  (item_id,branch_id),
        KEY branch_id (branch_id)
    ) $c;";

    // Supplier routes: which shops a supplier visits on a weekday (weekday 1 = Mon … 7 = Sun)
    // or on one date (route_date). A dated route replaces the weekly one on that date.
    $sql[] = "CREATE TABLE " . dist_t('routes') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        company_id bigint(20) unsigned NOT NULL,
        branch_id bigint(20) unsigned NOT NULL,
        supplier_id bigint(20) unsigned NOT NULL,
        name varchar(191) NOT NULL DEFAULT '',
        weekday tinyint(1) unsigned NOT NULL DEFAULT 0,
        route_date date NULL,
        note varchar(255) NOT NULL DEFAULT '',
        created_by bigint(20) unsigned NOT NULL DEFAULT 0,
        created_at datetime NOT NULL,
        updated_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY company_id (company_id),
        KEY branch_id (branch_id),
        KEY supplier_id (supplier_id),
        KEY route_date (route_date)
    ) $c;";

    $sql[] = "CREATE TABLE " . dist_t('route_stops') . " (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        route_id bigint(20) unsigned NOT NULL,
        shop_id bigint(20) unsigned NOT NULL,
        sort_order int(11) NOT NULL DEFAULT 0,
        road varchar(255) NOT NULL DEFAULT '',
        PRIMARY KEY  (id),
        KEY route_id (route_id),
        KEY shop_id (shop_id)
    ) $c;";

    foreach ($sql as $q) dbDelta($q);

    // dbDelta can skip a new column on some hosts; add any that are still missing
    $ensure = [
        'items'       => ['image_id' => "bigint(20) unsigned NOT NULL DEFAULT 0 AFTER status"],
        'order_items' => ['list_price' => "decimal(14,2) NOT NULL DEFAULT 0 AFTER price"],
        'shops'       => [
            'opening_balance' => "decimal(14,2) NOT NULL DEFAULT 0 AFTER credit_limit",
            'opening_date'    => "date NULL AFTER opening_balance",
            'opening_note'    => "varchar(255) NOT NULL DEFAULT '' AFTER opening_date",
            'opening_by'      => "bigint(20) unsigned NOT NULL DEFAULT 0 AFTER opening_note",
            'opening_at'      => "datetime NULL AFTER opening_by",
            'supplier_id'     => "bigint(20) unsigned NOT NULL DEFAULT 0 AFTER opening_at",
        ],
        'attendance'  => [
            'phone_ip'   => "varchar(64) NOT NULL DEFAULT '' AFTER ip",
            'device'     => "varchar(191) NOT NULL DEFAULT '' AFTER phone_ip",
            'user_agent' => "varchar(255) NOT NULL DEFAULT '' AFTER device",
        ],
        'damages'     => [
            'claim_id'    => "bigint(20) unsigned NOT NULL DEFAULT 0 AFTER resolved_note",
            'shop_id'     => "bigint(20) unsigned NOT NULL DEFAULT 0 AFTER claim_id",
            'supplier_id' => "bigint(20) unsigned NOT NULL DEFAULT 0 AFTER shop_id",
        ],
    ];
    foreach ($ensure as $table => $cols) {
        $t = dist_t($table);
        foreach ($cols as $col => $def) {
            if (!$wpdb->get_var($wpdb->prepare("SHOW COLUMNS FROM $t LIKE %s", $col))) {
                $wpdb->query("ALTER TABLE $t ADD COLUMN $col $def");
            }
        }
    }

    // 1.3.0: purchases saved before the tax columns had only a total: that was the gross
    $wpdb->query("UPDATE " . dist_t('purchases') . " SET gross = total WHERE gross = 0 AND total > 0 AND st_amount = 0 AND wht_amount = 0 AND comp_amount = 0 AND freight = 0");
    // 1.9.0: shops a supplier added become that supplier's; the rest stay branch-level
    if ($prev && version_compare($prev, '1.9.0', '<')) {
        $wpdb->query($wpdb->prepare(
            "UPDATE " . dist_t('shops') . " s JOIN {$wpdb->usermeta} um ON um.user_id = s.created_by AND um.meta_key = %s
             SET s.supplier_id = s.created_by WHERE s.supplier_id = 0 AND um.meta_value LIKE %s",
            $wpdb->prefix . 'capabilities', '%distributor_supplier%'
        ));
    }
    update_option('dist_db_version', DIST_DB_VERSION);
}

/* ============================================================
 * GENERIC HELPERS
 * ============================================================ */

// Pakistan time for everything the app records (orders, payments, attendance, dates…),
// whatever the WordPress timezone is (the site is on UTC for the other apps). Another
// timezone can be set with define('DIST_TIMEZONE', 'Asia/Dubai') in wp-config.php.
function dist_tz() {
    static $tz = null;
    if (!$tz) $tz = new DateTimeZone(defined('DIST_TIMEZONE') ? DIST_TIMEZONE : 'Asia/Karachi');
    return $tz;
}
function dist_time($format) { return (new DateTime('now', dist_tz()))->format($format); }
function dist_now()   { return dist_time('Y-m-d H:i:s'); }
function dist_today() { return dist_time('Y-m-d'); }

function dist_err($message, $status = 400, $extra = []) {
    return new WP_REST_Response(array_merge(['success' => false, 'message' => $message], $extra), $status);
}

function dist_ok($data = []) {
    $res = new WP_REST_Response(array_merge(['success' => true], $data), 200);
    $res->header('Cache-Control', 'no-store');
    return $res;
}

// Half-up to cents, the same on every PHP version and in the app (services/pricing.js):
// the tiny nudge makes 833.325 (stored as 833.32499…) round to 833.33
function dist_money($v) {
    $v = (float) $v;
    return ($v < 0 ? -1 : 1) * round(abs($v) * 100 + 1e-6) / 100;
}
function dist_qty($v)   { return round((float) $v, 3); }

function dist_date_param($value) {
    $value = sanitize_text_field((string) $value);
    return preg_match('/^\d{4}-\d{2}-\d{2}$/', $value) ? $value : '';
}

function dist_text($v, $max = 191) {
    return mb_substr(sanitize_text_field((string) $v), 0, $max);
}

// Request params merged from query + JSON body
function dist_p($request, $key, $default = null) {
    $v = $request->get_param($key);
    return $v === null ? $default : $v;
}

function dist_page($request) {
    return max(1, intval(dist_p($request, 'page', 1)));
}

// Builds "WHERE ..." from [sql_fragment, args...] pairs
function dist_where(array $parts) {
    global $wpdb;
    $sql = [];
    $args = [];
    foreach ($parts as $p) {
        $sql[] = $p[0];
        for ($i = 1; $i < count($p); $i++) $args[] = $p[$i];
    }
    if (!$sql) return '';
    $where = ' WHERE ' . implode(' AND ', $sql);
    return $args ? $wpdb->prepare($where, $args) : $where;
}

function dist_user_name($user_id) {
    static $cache = [];
    if (!$user_id) return '';
    if (!isset($cache[$user_id])) {
        $u = get_userdata($user_id);
        $cache[$user_id] = $u ? $u->display_name : '';
    }
    return $cache[$user_id];
}

/* ============================================================
 * COMPANY / SUBSCRIPTION
 * ============================================================ */

function dist_company_name($company_id) {
    $name = get_user_meta($company_id, 'dist_company_name', true);
    return $name ?: dist_user_name($company_id);
}

// Returns '' when the company may use the app, otherwise the reason
function dist_company_block_reason($company_id) {
    $company = get_userdata($company_id);
    if (!$company || dist_user_role($company) !== 'distributor_superadmin') {
        return 'This account is not linked to a distributor.';
    }
    if (get_user_meta($company_id, 'dist_subscription_status', true) === 'suspended') {
        return 'Your subscription is suspended. Please contact support.';
    }
    $until = get_user_meta($company_id, 'dist_subscription_until', true);
    if ($until && $until < dist_today()) {
        return 'Your subscription expired on ' . $until . '. Please renew to continue.';
    }
    return '';
}

function dist_company_info($company_id) {
    return [
        'id'                 => (int) $company_id,
        'name'               => dist_company_name($company_id),
        'currency'           => get_user_meta($company_id, 'dist_currency', true) ?: 'Rs',
        'subscription_until' => get_user_meta($company_id, 'dist_subscription_until', true) ?: null,
        'max_branches'       => (int) get_user_meta($company_id, 'dist_max_branches', true),
        // Printed on bills and order sheets; the superadmin sets these in the app
        'logo_url'           => dist_company_logo_url($company_id),
        'support_phone'      => (string) get_user_meta($company_id, 'dist_support_phone', true),
        'bill_caption'       => (string) get_user_meta($company_id, 'dist_bill_caption', true),
        // Shown on the Book order screen before any item is added
        'order_image_url'    => dist_company_logo_url($company_id, 'dist_order_image_id'),
        // Whether branch admins see profit (dashboard, P&L, order and sales profit); default on
        'branch_profit'      => get_user_meta($company_id, 'dist_branch_profit', true) !== '0',
    ];
}

// Head office always sees profit; branch admins unless head office turned it off; order bookers never
function dist_can_see_profit($ctx) {
    if (dist_is_super($ctx)) return true;
    if (dist_is_supplier($ctx)) return false;
    return get_user_meta($ctx['company_id'], 'dist_branch_profit', true) !== '0';
}

function dist_company_logo_url($company_id, $key = 'dist_logo_id') {
    $id = (int) get_user_meta($company_id, $key, true);
    $url = $id ? wp_get_attachment_url($id) : '';
    return $url ?: '';
}

/* ============================================================
 * AUTH
 * ============================================================ */

function dist_request_token($request) {
    $auth = $request->get_header('authorization');
    if ($auth && stripos($auth, 'bearer ') === 0) {
        return trim(substr($auth, 7));
    }
    return sanitize_text_field((string) $request->get_param('token'));
}

function dist_create_session($user_id) {
    global $wpdb;
    $token = wp_generate_password(48, false, false);
    $now = dist_now();
    $wpdb->insert(dist_t('sessions'), [
        'user_id'    => $user_id,
        'token_hash' => hash('sha256', $token),
        'created_at' => $now,
        'last_seen'  => $now,
    ]);
    // Keep the 10 newest devices per user
    $old = $wpdb->get_col($wpdb->prepare(
        "SELECT id FROM " . dist_t('sessions') . " WHERE user_id = %d ORDER BY id DESC LIMIT 1000 OFFSET 10",
        $user_id
    ));
    if ($old) {
        $wpdb->query("DELETE FROM " . dist_t('sessions') . " WHERE id IN (" . implode(',', array_map('intval', $old)) . ")");
    }
    return $token;
}

function dist_end_sessions($user_id) {
    global $wpdb;
    $wpdb->delete(dist_t('sessions'), ['user_id' => $user_id]);
}

// Builds the logged-in context for a user, or returns the reason they can't use the app
function dist_build_ctx($user) {
    global $wpdb;
    $role = dist_user_role($user);
    if (!$role) return 'This account cannot use the distributor app.';

    if (get_user_meta($user->ID, 'dist_status', true) === 'inactive') {
        return 'Your account has been disabled.';
    }

    $company_id = $role === 'distributor_superadmin' ? $user->ID : intval(get_user_meta($user->ID, 'dist_company_id', true));
    $reason = dist_company_block_reason($company_id);
    if ($reason) return $reason;

    $branch = null;
    if ($role !== 'distributor_superadmin') {
        $branch_id = intval(get_user_meta($user->ID, 'dist_branch_id', true));
        $branch = $wpdb->get_row($wpdb->prepare(
            "SELECT * FROM " . dist_t('branches') . " WHERE id = %d AND company_id = %d",
            $branch_id, $company_id
        ));
        if (!$branch) return 'Your branch was not found.';
        if ($branch->status !== 'active') return 'Your branch has been disabled.';
    }

    return [
        'user'       => $user,
        'user_id'    => (int) $user->ID,
        'role'       => $role,
        'company_id' => (int) $company_id,
        'branch_id'  => $branch ? (int) $branch->id : 0,
        'branch'     => $branch,
    ];
}

function dist_ctx($set = null) {
    static $ctx = null;
    if ($set !== null) $ctx = $set;
    return $ctx;
}

function dist_permission($roles) {
    return function ($request) use ($roles) {
        global $wpdb;
        $token = dist_request_token($request);
        if (strlen($token) < 32) {
            return new WP_Error('dist_auth', 'Please log in again', ['status' => 401]);
        }
        $session = $wpdb->get_row($wpdb->prepare(
            "SELECT * FROM " . dist_t('sessions') . " WHERE token_hash = %s",
            hash('sha256', $token)
        ));
        $user = $session ? get_userdata($session->user_id) : null;
        if (!$user) {
            return new WP_Error('dist_auth', 'Please log in again', ['status' => 401]);
        }
        $ctx = dist_build_ctx($user);
        if (!is_array($ctx)) {
            return new WP_Error('dist_blocked', $ctx, ['status' => 401]);
        }
        if ($roles && !in_array($ctx['role'], $roles, true)) {
            return new WP_Error('dist_forbidden', 'You are not allowed to do this.', ['status' => 403]);
        }
        // Both sides in Pakistan time (last_seen is saved with dist_now())
        if (strtotime($session->last_seen) < strtotime(dist_now()) - 3600) {
            $wpdb->update(dist_t('sessions'), ['last_seen' => dist_now()], ['id' => $session->id]);
        }
        $ctx['session_id'] = (int) $session->id;
        dist_ctx($ctx);
        return true;
    };
}

// WP_Error from permission_callback → keep the { success:false, message } shape the app expects
add_filter('rest_request_after_callbacks', function ($response, $handler, $request) {
    if (is_wp_error($response) && strpos($request->get_route(), '/' . DIST_NS . '/') === 0) {
        $data = $response->get_error_data();
        return dist_err($response->get_error_message(), $data['status'] ?? 400);
    }
    return $response;
}, 10, 3);

const DIST_ALL    = ['distributor_superadmin', 'distributor_branch_admin', 'distributor_supplier'];
const DIST_ADMINS = ['distributor_superadmin', 'distributor_branch_admin'];
const DIST_SUPER  = ['distributor_superadmin'];

function dist_route($path, $methods, $callback, $roles = DIST_ALL) {
    register_rest_route(DIST_NS, $path, [
        'methods'             => $methods,
        'callback'            => $callback,
        'permission_callback' => $roles === null ? '__return_true' : dist_permission($roles),
    ]);
}

/* ------------------------------------------------------------
 * Branch scope
 *   superadmin  → any branch of the company, or 0 for "all"
 *   others      → always their own branch
 * ------------------------------------------------------------ */

function dist_is_super($ctx)    { return $ctx['role'] === 'distributor_superadmin'; }
function dist_is_supplier($ctx) { return $ctx['role'] === 'distributor_supplier'; }

function dist_branch_belongs($branch_id, $company_id) {
    global $wpdb;
    return (bool) $wpdb->get_var($wpdb->prepare(
        "SELECT id FROM " . dist_t('branches') . " WHERE id = %d AND company_id = %d",
        $branch_id, $company_id
    ));
}

// Read scope: 0 = all branches (superadmin only)
function dist_branch_scope($ctx, $request) {
    if (!dist_is_super($ctx)) return $ctx['branch_id'];
    $b = intval(dist_p($request, 'branch_id', 0));
    return ($b && dist_branch_belongs($b, $ctx['company_id'])) ? $b : 0;
}

// Write scope: must resolve to a single branch
function dist_branch_required($ctx, $request) {
    $b = dist_branch_scope($ctx, $request);
    return $b ?: null;
}

// Scoped WHERE parts for a table alias that has company_id and branch_id
function dist_scope_parts($ctx, $branch_id, $alias = '') {
    $a = $alias ? $alias . '.' : '';
    $parts = [["{$a}company_id = %d", $ctx['company_id']]];
    if ($branch_id) $parts[] = ["{$a}branch_id = %d", $branch_id];
    return $parts;
}

function dist_date_parts($request, $column) {
    $parts = [];
    $from = dist_date_param(dist_p($request, 'from'));
    $to   = dist_date_param(dist_p($request, 'to'));
    if ($from) $parts[] = ["$column >= %s", $from . ' 00:00:00'];
    if ($to)   $parts[] = ["$column <= %s", $to . ' 23:59:59'];
    return $parts;
}

function dist_branch_names($company_id) {
    global $wpdb;
    $rows = $wpdb->get_results($wpdb->prepare(
        "SELECT id, name FROM " . dist_t('branches') . " WHERE company_id = %d", $company_id
    ));
    $map = [];
    foreach ($rows as $r) $map[(int) $r->id] = $r->name;
    return $map;
}

/* ============================================================
 * PUSH NOTIFICATIONS (own token store: dist_push_tokens)
 * ============================================================ */

function dist_is_expo_token($t) {
    return (bool) preg_match('/^Expo(nent)?PushToken\[[^\]]+\]$/', $t);
}

function dist_store_push_token($user_id, $token, $remove = false) {
    $tokens = get_user_meta($user_id, 'dist_push_tokens', true);
    $tokens = is_array($tokens) ? array_values(array_diff($tokens, [$token])) : [];
    if (!$remove) $tokens[] = $token;
    update_user_meta($user_id, 'dist_push_tokens', array_slice($tokens, -10));
}

function dist_push(array $user_ids, $title, $body, $data = []) {
    $owners = [];
    foreach (array_unique(array_filter($user_ids)) as $uid) {
        $tokens = get_user_meta($uid, 'dist_push_tokens', true);
        foreach ((is_array($tokens) ? $tokens : []) as $t) $owners[$t] = $uid;
    }
    if (!$owners) return;

    foreach (array_chunk(array_keys($owners), 100) as $chunk) {
        $messages = array_map(function ($to) use ($title, $body, $data) {
            return [
                'to' => $to, 'title' => $title, 'body' => $body, 'data' => (object) $data,
                'sound' => 'default', 'channelId' => 'default', 'priority' => 'high',
            ];
        }, $chunk);
        $res = wp_remote_post('https://exp.host/--/api/v2/push/send', [
            'headers'  => ['Content-Type' => 'application/json', 'Accept' => 'application/json'],
            'body'     => wp_json_encode($messages),
            'timeout'  => 10,
        ]);
        if (is_wp_error($res)) {
            error_log('Distributor push failed: ' . $res->get_error_message());
            continue;
        }
        $tickets = json_decode(wp_remote_retrieve_body($res), true)['data'] ?? [];
        foreach ($tickets as $i => $ticket) {
            if (($ticket['details']['error'] ?? '') === 'DeviceNotRegistered' && isset($chunk[$i])) {
                dist_store_push_token($owners[$chunk[$i]], $chunk[$i], true);
            }
        }
    }
}

function dist_branch_user_ids($branch_id, $role) {
    return get_users([
        'role'       => $role,
        'meta_key'   => 'dist_branch_id',
        'meta_value' => $branch_id,
        'fields'     => 'ID',
    ]);
}

/* ============================================================
 * ROUTES
 * ============================================================ */

add_action('rest_api_init', function () {
    // Account
    dist_route('/login', 'POST', 'dist_login', null);
    dist_route('/logout', 'POST', 'dist_logout');
    dist_route('/me', 'GET', 'dist_me');
    dist_route('/change-password', 'POST', 'dist_change_password');
    dist_route('/push-token', 'POST', 'dist_push_token');

    // Company details for bills (logo, support phone, caption)
    dist_route('/company/save', 'POST', 'dist_company_save', DIST_SUPER);

    // Dashboard
    dist_route('/dashboard', 'GET', 'dist_dashboard');

    // Branches (superadmin)
    dist_route('/branches', 'GET', 'dist_branches_list', DIST_ADMINS);
    dist_route('/branches/save', 'POST', 'dist_branches_save', DIST_SUPER);

    // Suppliers (branch admin, or superadmin with branch_id)
    dist_route('/suppliers', 'GET', 'dist_suppliers_list', DIST_ADMINS);
    dist_route('/suppliers/save', 'POST', 'dist_suppliers_save', DIST_ADMINS);

    // Catalogue
    dist_route('/categories', 'GET', 'dist_categories_list');
    dist_route('/categories/save', 'POST', 'dist_categories_save', DIST_ADMINS);
    dist_route('/items', 'GET', 'dist_items_list');
    dist_route('/items/save', 'POST', 'dist_items_save', DIST_ADMINS);

    // Stock
    dist_route('/stock', 'GET', 'dist_stock_list', DIST_ADMINS);
    dist_route('/stock/adjust', 'POST', 'dist_stock_adjust', DIST_ADMINS);
    dist_route('/stock/moves', 'GET', 'dist_stock_moves', DIST_ADMINS);

    // Damaged stock: head office (any branch) and branch admins (their own)
    dist_route('/damages', 'GET', 'dist_damages_list', DIST_ADMINS);
    dist_route('/damages/save', 'POST', 'dist_damages_save', DIST_ADMINS);
    dist_route('/damages/resolve', 'POST', 'dist_damages_resolve', DIST_ADMINS);
    dist_route('/damages/claim', 'POST', 'dist_damages_claim', DIST_ADMINS);

    // Shops & credit
    dist_route('/shops', 'GET', 'dist_shops_list');
    dist_route('/shops/save', 'POST', 'dist_shops_save');
    dist_route('/shops/ledger', 'GET', 'dist_shop_ledger');
    dist_route('/shops/opening-balance', 'POST', 'dist_shop_opening_balance', DIST_SUPER);
    dist_route('/credits', 'GET', 'dist_credits');

    // Orders
    dist_route('/orders', 'GET', 'dist_orders_list');
    dist_route('/orders/view', 'GET', 'dist_order_view');
    dist_route('/orders/save', 'POST', 'dist_order_save');
    dist_route('/orders/status', 'POST', 'dist_order_status');
    dist_route('/orders/confirm-all', 'POST', 'dist_orders_confirm_all', DIST_SUPER);

    // Payments / collections
    dist_route('/payments', 'GET', 'dist_payments_list');
    dist_route('/payments/save', 'POST', 'dist_payments_save');
    dist_route('/payments/delete', 'POST', 'dist_payments_delete', DIST_ADMINS);

    // Expenses
    // Expenses: head office and branch admins only (suppliers don't record expenses)
    dist_route('/expenses', 'GET', 'dist_expenses_list', DIST_ADMINS);
    dist_route('/expenses/save', 'POST', 'dist_expenses_save', DIST_ADMINS);
    dist_route('/expenses/delete', 'POST', 'dist_expenses_delete', DIST_ADMINS);

    // Order sheet: what was ordered, by supplier / branch / shop / category / item / date
    dist_route('/order-sheet', 'GET', 'dist_order_sheet');

    // Assets
    // Vendors & purchases: head office and branch admins; deleting is head office only
    dist_route('/vendors', 'GET', 'dist_vendors_list', DIST_ADMINS);
    dist_route('/vendors/save', 'POST', 'dist_vendors_save', DIST_ADMINS);
    dist_route('/vendors/ledger', 'GET', 'dist_vendor_ledger', DIST_ADMINS);
    dist_route('/vendors/opening-balance', 'POST', 'dist_vendor_opening_balance', DIST_SUPER);
    dist_route('/purchases', 'GET', 'dist_purchases_list', DIST_ADMINS);
    dist_route('/purchases/view', 'GET', 'dist_purchase_view', DIST_ADMINS);
    dist_route('/purchases/save', 'POST', 'dist_purchase_save', DIST_ADMINS);
    dist_route('/purchases/delete', 'POST', 'dist_purchase_delete', DIST_SUPER);
    dist_route('/vendor-payments/save', 'POST', 'dist_vendor_payment_save', DIST_ADMINS);
    dist_route('/vendor-payments/delete', 'POST', 'dist_vendor_payment_delete', DIST_SUPER);
    dist_route('/vendor-payments/receipt', 'POST', 'dist_vendor_payment_receipt', DIST_ADMINS);

    dist_route('/assets', 'GET', 'dist_assets_list', DIST_ADMINS);
    dist_route('/assets/save', 'POST', 'dist_assets_save', DIST_ADMINS);
    dist_route('/assets/delete', 'POST', 'dist_assets_delete', DIST_ADMINS);

    // Attendance: branch admins and order bookers mark once a day
    dist_route('/attendance/today', 'GET', 'dist_attendance_today');
    dist_route('/attendance/mark', 'POST', 'dist_attendance_mark', ['distributor_branch_admin', 'distributor_supplier']);
    dist_route('/attendance', 'GET', 'dist_attendance_list');

    // Supplier routes: suppliers manage their own; branch admins their branch; head office all
    dist_route('/routes', 'GET', 'dist_routes_list');
    dist_route('/routes/view', 'GET', 'dist_route_view');
    dist_route('/routes/save', 'POST', 'dist_route_save');
    dist_route('/routes/delete', 'POST', 'dist_route_delete');

    // Reports
    dist_route('/reports/sales', 'GET', 'dist_report_sales');
    dist_route('/reports/profit-loss', 'GET', 'dist_report_profit_loss', DIST_ADMINS);
    dist_route('/reports/collections', 'GET', 'dist_report_collections');
});

/* ============================================================
 * ACCOUNT
 * ============================================================ */

function dist_profile($ctx) {
    $u = $ctx['user'];
    return [
        'id'          => $ctx['user_id'],
        'name'        => $u->display_name,
        'email'       => $u->user_email,
        'phone'       => get_user_meta($u->ID, 'dist_phone', true) ?: '',
        'role'        => $ctx['role'],
        'company'     => dist_company_info($ctx['company_id']),
        'branch'      => $ctx['branch'] ? [
            'id'       => (int) $ctx['branch']->id,
            'name'     => $ctx['branch']->name,
            'location' => $ctx['branch']->location,
        ] : null,
    ];
}

/* ------------------------------------------------------------
 * Company details printed on bills: logo, support phone, caption
 * ------------------------------------------------------------ */

function dist_company_save($request) {
    $company_id = dist_ctx()['company_id'];
    if ($request->has_param('support_phone')) {
        update_user_meta($company_id, 'dist_support_phone', dist_text(dist_p($request, 'support_phone', ''), 40));
    }
    if ($request->has_param('bill_caption')) {
        $caption = sanitize_textarea_field((string) dist_p($request, 'bill_caption', ''));
        update_user_meta($company_id, 'dist_bill_caption', mb_substr($caption, 0, 300));
    }
    $logo = (string) dist_p($request, 'logo', '');
    if ($logo !== '') {
        $saved = dist_save_logo($company_id, $logo);
        if (is_wp_error($saved)) return dist_err($saved->get_error_message());
    } elseif (dist_p($request, 'remove_logo')) {
        dist_delete_logo($company_id);
    }
    $order_image = (string) dist_p($request, 'order_image', '');
    if ($order_image !== '') {
        $saved = dist_save_logo($company_id, $order_image, 'dist_order_image_id', 'order booking image');
        if (is_wp_error($saved)) return dist_err($saved->get_error_message());
    } elseif (dist_p($request, 'remove_order_image')) {
        dist_delete_logo($company_id, 'dist_order_image_id');
    }
    if ($request->has_param('branch_profit')) {
        update_user_meta($company_id, 'dist_branch_profit', dist_p($request, 'branch_profit') ? '1' : '0');
    }
    return dist_ok(['company' => dist_company_info($company_id), 'message' => 'Company details saved.']);
}

// $data: base64 image, with or without a data: prefix. Stored as a media attachment.
// Company image (the logo, or another one under $key, e.g. the order booking image)
function dist_save_logo($company_id, $data, $key = 'dist_logo_id', $what = 'logo') {
    if (preg_match('#^data:image/[a-z0-9.+-]+;base64,#i', $data, $m)) $data = substr($data, strlen($m[0]));
    $bin = base64_decode(preg_replace('/\s+/', '', $data), true);
    if ($bin === false || strlen($bin) < 64) return new WP_Error('dist_logo', "The $what image could not be read.");
    if (strlen($bin) > 2 * 1024 * 1024) return new WP_Error('dist_logo', "The $what must be smaller than 2 MB.");

    $info = @getimagesizefromstring($bin);
    $types = ['image/png' => 'png', 'image/jpeg' => 'jpg', 'image/webp' => 'webp', 'image/gif' => 'gif'];
    if (!$info || !isset($types[$info['mime']])) return new WP_Error('dist_logo', 'Please choose a PNG or JPG image.');

    $upload = wp_upload_bits('dist-' . ($key === 'dist_logo_id' ? 'logo' : 'image') . '-' . $company_id . '-' . time() . '.' . $types[$info['mime']], null, $bin);
    if (!empty($upload['error'])) return new WP_Error('dist_logo', "Could not save the $what: " . $upload['error']);

    $attachment_id = wp_insert_attachment([
        'post_mime_type' => $info['mime'],
        'post_title'     => dist_company_name($company_id) . ' ' . $what,
        'post_content'   => '',
        'post_status'    => 'inherit',
    ], $upload['file']);
    if (!$attachment_id || is_wp_error($attachment_id)) {
        wp_delete_file($upload['file']);
        return new WP_Error('dist_logo', "Could not save the $what.");
    }
    dist_delete_logo($company_id, $key);
    update_user_meta($company_id, $key, $attachment_id);
    return $attachment_id;
}

function dist_delete_logo($company_id, $key = 'dist_logo_id') {
    $old = (int) get_user_meta($company_id, $key, true);
    if ($old && get_post_type($old) === 'attachment') wp_delete_attachment($old, true);
    delete_user_meta($company_id, $key);
}

function dist_login($request) {
    $login    = trim((string) dist_p($request, 'email', ''));
    $password = (string) dist_p($request, 'password', '');
    if ($login === '' || $password === '') {
        return dist_err('Enter your email and password.');
    }

    $user = wp_authenticate($login, $password);
    if (is_wp_error($user)) {
        return dist_err('Invalid email or password.', 401);
    }
    $ctx = dist_build_ctx($user);
    if (!is_array($ctx)) {
        return dist_err($ctx, 403);
    }

    return dist_ok([
        'token' => dist_create_session($user->ID),
        'user'  => dist_profile($ctx),
    ]);
}

function dist_logout($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $push = sanitize_text_field((string) dist_p($request, 'push_token', ''));
    if ($push) dist_store_push_token($ctx['user_id'], $push, true);
    $wpdb->delete(dist_t('sessions'), ['id' => $ctx['session_id']]);
    return dist_ok();
}

function dist_me($request) {
    return dist_ok(['user' => dist_profile(dist_ctx())]);
}

function dist_change_password($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $current = (string) dist_p($request, 'current_password', '');
    $new     = (string) dist_p($request, 'new_password', '');
    if (!wp_check_password($current, $ctx['user']->user_pass, $ctx['user_id'])) {
        return dist_err('Current password is incorrect.');
    }
    if (strlen($new) < 6) return dist_err('New password must be at least 6 characters.');
    wp_set_password($new, $ctx['user_id']);
    // Sign out other devices, keep this one
    $wpdb->query($wpdb->prepare(
        "DELETE FROM " . dist_t('sessions') . " WHERE user_id = %d AND id <> %d",
        $ctx['user_id'], $ctx['session_id']
    ));
    return dist_ok(['message' => 'Password changed.']);
}

function dist_push_token($request) {
    $ctx = dist_ctx();
    $token = sanitize_text_field((string) dist_p($request, 'push_token', ''));
    if (!dist_is_expo_token($token)) return dist_err('Invalid push token.');
    dist_store_push_token($ctx['user_id'], $token, (bool) dist_p($request, 'remove', false));
    return dist_ok();
}

/* ============================================================
 * USERS (branch admins / suppliers) — shared create/update
 * ============================================================ */

function dist_save_app_user($existing_id, $role, $company_id, $branch_id, $name, $email, $phone, $password, $status) {
    $email = sanitize_email($email);

    if ($existing_id) {
        $u = get_userdata($existing_id);
        if (!$u) return 'User not found.';
        $update = ['ID' => $existing_id];
        if ($name)  $update['display_name'] = $name;
        if ($email && strtolower($email) !== strtolower($u->user_email)) {
            if (!is_email($email)) return 'Enter a valid email.';
            if (email_exists($email)) return 'This email is already used by another account.';
            $update['user_email'] = $email;
        }
        $r = wp_update_user($update);
        if (is_wp_error($r)) return $r->get_error_message();
        if ($password !== '') {
            if (strlen($password) < 6) return 'Password must be at least 6 characters.';
            wp_set_password($password, $existing_id);
            dist_end_sessions($existing_id);
        }
        if ($phone !== null) update_user_meta($existing_id, 'dist_phone', $phone);
        if ($status) {
            update_user_meta($existing_id, 'dist_status', $status);
            if ($status === 'inactive') dist_end_sessions($existing_id);
        }
        return (int) $existing_id;
    }

    if (!$name) return 'Enter a name.';
    if (!is_email($email)) return 'Enter a valid email.';
    if (email_exists($email) || username_exists($email)) return 'This email is already used by another account.';
    if (strlen($password) < 6) return 'Password must be at least 6 characters.';

    $user_id = wp_insert_user([
        'user_login'   => $email,
        'user_email'   => $email,
        'user_pass'    => $password,
        'display_name' => $name,
        'first_name'   => $name,
        'role'         => $role,
    ]);
    if (is_wp_error($user_id)) return $user_id->get_error_message();

    update_user_meta($user_id, 'dist_company_id', $company_id);
    update_user_meta($user_id, 'dist_branch_id', $branch_id);
    update_user_meta($user_id, 'dist_phone', $phone ?: '');
    update_user_meta($user_id, 'dist_status', 'active');
    return (int) $user_id;
}

function dist_user_row($u) {
    return [
        'id'     => (int) $u->ID,
        'name'   => $u->display_name,
        'email'  => $u->user_email,
        'phone'  => get_user_meta($u->ID, 'dist_phone', true) ?: '',
        'status' => get_user_meta($u->ID, 'dist_status', true) ?: 'active',
    ];
}

/* ============================================================
 * BRANCHES
 * ============================================================ */

function dist_branches_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = [['company_id = %d', $ctx['company_id']]];
    if (!dist_is_super($ctx)) $where[] = ['id = %d', $ctx['branch_id']];

    $rows = $wpdb->get_results("SELECT * FROM " . dist_t('branches') . dist_where($where) . " ORDER BY name ASC");
    $out = [];
    foreach ($rows as $b) {
        $admins = get_users(['role' => 'distributor_branch_admin', 'meta_key' => 'dist_branch_id', 'meta_value' => $b->id]);
        $supplier_count = count(dist_branch_user_ids($b->id, 'distributor_supplier'));
        $out[] = [
            'id'        => (int) $b->id,
            'name'      => $b->name,
            'location'  => $b->location,
            'phone'     => $b->phone,
            'status'    => $b->status,
            'admin'     => $admins ? dist_user_row($admins[0]) : null,
            'suppliers' => $supplier_count,
            'created_at'=> $b->created_at,
        ];
    }
    return dist_ok(['branches' => $out]);
}

function dist_branches_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $id       = intval(dist_p($request, 'id', 0));
    $name     = dist_text(dist_p($request, 'name', ''));
    $location = dist_text(dist_p($request, 'location', ''), 255);
    $phone    = dist_text(dist_p($request, 'phone', ''), 50);
    $status   = dist_p($request, 'status', '') === 'inactive' ? 'inactive' : 'active';
    $email    = (string) dist_p($request, 'email', '');
    $password = (string) dist_p($request, 'password', '');
    $admin_name = dist_text(dist_p($request, 'admin_name', '')) ?: $name;

    if (!$name) return dist_err('Enter the branch name.');

    if ($id) {
        $branch = $wpdb->get_row($wpdb->prepare(
            "SELECT * FROM " . dist_t('branches') . " WHERE id = %d AND company_id = %d", $id, $ctx['company_id']
        ));
        if (!$branch) return dist_err('Branch not found.', 404);

        $wpdb->update(dist_t('branches'), compact('name', 'location', 'phone', 'status'), ['id' => $id]);

        $admins = get_users(['role' => 'distributor_branch_admin', 'meta_key' => 'dist_branch_id', 'meta_value' => $id, 'fields' => 'ID']);
        if ($admins) {
            $r = dist_save_app_user($admins[0], 'distributor_branch_admin', $ctx['company_id'], $id, $admin_name, $email, $phone, $password, '');
            if (is_string($r)) return dist_err($r);
        } elseif ($email) {
            $r = dist_save_app_user(0, 'distributor_branch_admin', $ctx['company_id'], $id, $admin_name, $email, $phone, $password, '');
            if (is_string($r)) return dist_err($r);
        }
        // Disabling a branch signs out everyone in it
        if ($status === 'inactive') {
            foreach (array_merge(
                dist_branch_user_ids($id, 'distributor_branch_admin'),
                dist_branch_user_ids($id, 'distributor_supplier')
            ) as $uid) dist_end_sessions($uid);
        }
        return dist_ok(['id' => $id, 'message' => 'Branch updated.']);
    }

    $max = (int) get_user_meta($ctx['company_id'], 'dist_max_branches', true);
    if ($max > 0) {
        $count = (int) $wpdb->get_var($wpdb->prepare(
            "SELECT COUNT(*) FROM " . dist_t('branches') . " WHERE company_id = %d", $ctx['company_id']
        ));
        if ($count >= $max) return dist_err("Your plan allows $max branches. Please upgrade to add more.");
    }

    if (!is_email(sanitize_email($email))) return dist_err('Enter a valid email for the branch login.');
    if (email_exists(sanitize_email($email))) return dist_err('This email is already used by another account.');
    if (strlen($password) < 6) return dist_err('Password must be at least 6 characters.');

    $wpdb->insert(dist_t('branches'), [
        'company_id' => $ctx['company_id'],
        'name'       => $name,
        'location'   => $location,
        'phone'      => $phone,
        'status'     => 'active',
        'created_at' => dist_now(),
    ]);
    $branch_id = (int) $wpdb->insert_id;

    $r = dist_save_app_user(0, 'distributor_branch_admin', $ctx['company_id'], $branch_id, $admin_name, $email, $phone, $password, '');
    if (is_string($r)) {
        $wpdb->delete(dist_t('branches'), ['id' => $branch_id]);
        return dist_err($r);
    }
    return dist_ok(['id' => $branch_id, 'message' => 'Branch created.']);
}

/* ============================================================
 * SUPPLIERS
 * ============================================================ */

function dist_suppliers_list($request) {
    $ctx = dist_ctx();
    $branch_id = dist_branch_scope($ctx, $request);
    $args = ['role' => 'distributor_supplier', 'orderby' => 'display_name', 'order' => 'ASC'];
    $args['meta_query'] = [['key' => 'dist_company_id', 'value' => $ctx['company_id']]];
    if ($branch_id) $args['meta_query'][] = ['key' => 'dist_branch_id', 'value' => $branch_id];

    $names = dist_branch_names($ctx['company_id']);
    $out = [];
    foreach (get_users($args) as $u) {
        $row = dist_user_row($u);
        $bid = (int) get_user_meta($u->ID, 'dist_branch_id', true);
        $row['branch_id'] = $bid;
        $row['branch_name'] = $names[$bid] ?? '';
        $out[] = $row;
    }
    return dist_ok(['suppliers' => $out]);
}

function dist_suppliers_save($request) {
    $ctx = dist_ctx();
    $id = intval(dist_p($request, 'id', 0));
    $name     = dist_text(dist_p($request, 'name', ''));
    $email    = (string) dist_p($request, 'email', '');
    $phone    = dist_text(dist_p($request, 'phone', ''), 50);
    $password = (string) dist_p($request, 'password', '');
    $status   = in_array(dist_p($request, 'status', ''), ['active', 'inactive'], true) ? dist_p($request, 'status') : '';

    if ($id) {
        $u = get_userdata($id);
        if (!$u || dist_user_role($u) !== 'distributor_supplier'
            || intval(get_user_meta($id, 'dist_company_id', true)) !== $ctx['company_id']
            || (!dist_is_super($ctx) && intval(get_user_meta($id, 'dist_branch_id', true)) !== $ctx['branch_id'])) {
            return dist_err('Order booker not found.', 404);
        }
        $branch_id = intval(get_user_meta($id, 'dist_branch_id', true));
    } else {
        $branch_id = dist_branch_required($ctx, $request);
        if (!$branch_id) return dist_err('Choose a branch.');
    }

    $r = dist_save_app_user($id, 'distributor_supplier', $ctx['company_id'], $branch_id, $name, $email, $phone, $password, $status);
    if (is_string($r)) return dist_err($r);
    return dist_ok(['id' => $r, 'message' => $id ? 'Order booker updated.' : 'Order booker created.']);
}

/* ============================================================
 * CATEGORIES
 * ============================================================ */

function dist_categories_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = [['c.company_id = %d', $ctx['company_id']]];
    if (dist_is_supplier($ctx) || dist_p($request, 'active')) $where[] = ["c.status = %s", 'active'];

    $rows = $wpdb->get_results(
        "SELECT c.*, (SELECT COUNT(*) FROM " . dist_t('items') . " i WHERE i.category_id = c.id) AS item_count
         FROM " . dist_t('categories') . " c" . dist_where($where) . " ORDER BY c.name ASC"
    );
    return dist_ok(['categories' => array_map(function ($c) {
        return ['id' => (int) $c->id, 'name' => $c->name, 'status' => $c->status, 'item_count' => (int) $c->item_count];
    }, $rows)]);
}

function dist_categories_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $id = intval(dist_p($request, 'id', 0));
    $name = dist_text(dist_p($request, 'name', ''));
    $status = dist_p($request, 'status', '') === 'inactive' ? 'inactive' : 'active';
    if (!$name) return dist_err('Enter the category name.');

    $dup = $wpdb->get_var($wpdb->prepare(
        "SELECT id FROM " . dist_t('categories') . " WHERE company_id = %d AND name = %s AND id <> %d",
        $ctx['company_id'], $name, $id
    ));
    if ($dup) return dist_err('A category with this name already exists.');

    if ($id) {
        $ok = $wpdb->update(dist_t('categories'), compact('name', 'status'), ['id' => $id, 'company_id' => $ctx['company_id']]);
        if ($ok === false) return dist_err('Could not save.');
        return dist_ok(['id' => $id, 'message' => 'Category updated.']);
    }
    $wpdb->insert(dist_t('categories'), [
        'company_id' => $ctx['company_id'], 'name' => $name, 'status' => $status, 'created_at' => dist_now(),
    ]);
    return dist_ok(['id' => (int) $wpdb->insert_id, 'message' => 'Category created.']);
}

/* ============================================================
 * ITEMS
 * ============================================================ */

/* ------------------------------------------------------------
 * Item availability per branch
 *   No item_branches rows = all branches; otherwise only the listed ones.
 * ------------------------------------------------------------ */

// SQL condition: item (alias) can be used in $branch_id
function dist_item_in_branch_sql($branch_id, $alias = 'i') {
    global $wpdb;
    $ib = dist_t('item_branches');
    return $wpdb->prepare(
        "(NOT EXISTS (SELECT 1 FROM $ib ib WHERE ib.item_id = $alias.id) OR EXISTS (SELECT 1 FROM $ib ib WHERE ib.item_id = $alias.id AND ib.branch_id = %d))",
        $branch_id
    );
}

// [item_id => [branch_id, …]] for limited items (all-branch items are absent)
function dist_item_branch_map(array $item_ids) {
    global $wpdb;
    $item_ids = array_filter(array_map('intval', $item_ids));
    if (!$item_ids) return [];
    $rows = $wpdb->get_results("SELECT item_id, branch_id FROM " . dist_t('item_branches') . " WHERE item_id IN (" . implode(',', $item_ids) . ")");
    $map = [];
    foreach ($rows as $r) $map[(int) $r->item_id][] = (int) $r->branch_id;
    return $map;
}

function dist_item_available($item_id, $branch_id) {
    $b = dist_item_branch_map([$item_id])[(int) $item_id] ?? [];
    return !$b || in_array((int) $branch_id, $b, true);
}

// Head office edits any item; a branch admin only items limited to their branch alone
function dist_item_editable($ctx, $branch_ids) {
    if (dist_is_super($ctx)) return true;
    if (dist_is_supplier($ctx)) return false;
    return $branch_ids === [$ctx['branch_id']];
}

function dist_set_item_branches($item_id, array $branch_ids) {
    global $wpdb;
    $wpdb->delete(dist_t('item_branches'), ['item_id' => $item_id]);
    foreach (array_unique(array_map('intval', $branch_ids)) as $b) {
        if ($b) $wpdb->insert(dist_t('item_branches'), ['item_id' => $item_id, 'branch_id' => $b]);
    }
}

function dist_items_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_scope($ctx, $request);

    $where = [['i.company_id = %d', $ctx['company_id']]];
    if (dist_is_supplier($ctx) || dist_p($request, 'active')) $where[] = ['i.status = %s', 'active'];
    // Branch staff see only their branch's items; head office sees all, or one branch's
    if ($branch_id) $where[] = [dist_item_in_branch_sql($branch_id)];
    $cat = intval(dist_p($request, 'category_id', 0));
    if ($cat) $where[] = ['i.category_id = %d', $cat];
    $search = dist_text(dist_p($request, 'search', ''));
    if ($search) {
        $like = '%' . $wpdb->esc_like($search) . '%';
        $where[] = ['(i.name LIKE %s OR i.sku LIKE %s)', $like, $like];
    }

    // Stock for the branch in scope, or the company total for "all branches"
    $stock_sql = $branch_id
        ? $wpdb->prepare("(SELECT s.qty FROM " . dist_t('stock') . " s WHERE s.item_id = i.id AND s.branch_id = %d)", $branch_id)
        : "(SELECT SUM(s.qty) FROM " . dist_t('stock') . " s WHERE s.item_id = i.id)";

    $rows = $wpdb->get_results(
        "SELECT i.*, c.name AS category_name, COALESCE($stock_sql, 0) AS stock
         FROM " . dist_t('items') . " i
         LEFT JOIN " . dist_t('categories') . " c ON c.id = i.category_id" .
        dist_where($where) . " ORDER BY i.name ASC"
    );

    $hide_cost = dist_is_supplier($ctx);
    $bmap = dist_item_branch_map(array_map(function ($i) { return $i->id; }, $rows));
    $names = dist_branch_names($ctx['company_id']);
    return dist_ok(['items' => array_map(function ($i) use ($hide_cost, $bmap, $names, $ctx) {
        $bids = $bmap[(int) $i->id] ?? [];
        $row = [
            'id'            => (int) $i->id,
            'name'          => $i->name,
            'sku'           => $i->sku,
            'unit'          => $i->unit,
            'category_id'   => (int) $i->category_id,
            'category_name' => $i->category_name ?: '',
            'sale_price'    => dist_money($i->sale_price),
            'low_stock'     => dist_qty($i->low_stock),
            'stock'         => dist_qty($i->stock),
            'status'        => $i->status,
            'image_url'     => dist_item_image_url($i->image_id),
            'branch_ids'    => $bids, // [] = all branches
            'branch_names'  => array_values(array_map(function ($b) use ($names) { return $names[$b] ?? ''; }, $bids)),
            'can_edit'      => dist_item_editable($ctx, $bids),
        ];
        if (!$hide_cost) $row['cost_price'] = dist_money($i->cost_price);
        return $row;
    }, $rows)]);
}

function dist_items_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $id = intval(dist_p($request, 'id', 0));
    $data = [
        'name'        => dist_text(dist_p($request, 'name', '')),
        'sku'         => dist_text(dist_p($request, 'sku', ''), 100),
        'unit'        => dist_text(dist_p($request, 'unit', 'pcs'), 30) ?: 'pcs',
        'category_id' => intval(dist_p($request, 'category_id', 0)),
        'cost_price'  => max(0, dist_money(dist_p($request, 'cost_price', 0))),
        'sale_price'  => max(0, dist_money(dist_p($request, 'sale_price', 0))),
        'low_stock'   => max(0, dist_qty(dist_p($request, 'low_stock', 0))),
        'status'      => dist_p($request, 'status', '') === 'inactive' ? 'inactive' : 'active',
        'updated_at'  => dist_now(),
    ];
    if (!$data['name']) return dist_err('Enter the item name.');
    if ($data['category_id']) {
        $ok = $wpdb->get_var($wpdb->prepare(
            "SELECT id FROM " . dist_t('categories') . " WHERE id = %d AND company_id = %d", $data['category_id'], $ctx['company_id']
        ));
        if (!$ok) return dist_err('Category not found.');
    }
    if ($data['sku']) {
        $dup = $wpdb->get_var($wpdb->prepare(
            "SELECT id FROM " . dist_t('items') . " WHERE company_id = %d AND sku = %s AND id <> %d",
            $ctx['company_id'], $data['sku'], $id
        ));
        if ($dup) return dist_err('Another item already uses this SKU.');
    }

    $old_image = 0;
    if ($id) {
        $existing = $wpdb->get_row($wpdb->prepare(
            "SELECT id, image_id FROM " . dist_t('items') . " WHERE id = %d AND company_id = %d", $id, $ctx['company_id']
        ));
        if (!$existing) return dist_err('Item not found.', 404);
        $current = dist_item_branch_map([$id])[$id] ?? [];
        if (!dist_is_super($ctx) && !dist_item_available($id, $ctx['branch_id'])) return dist_err('Item not found.', 404);
        if (!dist_item_editable($ctx, $current)) return dist_err('This item is shared by head office: only head office can change it.', 403);
        $old_image = (int) $existing->image_id;
    }

    // Branches: head office sends branch_ids ([] = all); a branch admin's items are their branch's
    if (dist_is_super($ctx)) {
        $raw_b = dist_p($request, 'branch_ids', []);
        $branch_ids = [];
        foreach (is_array($raw_b) ? $raw_b : [] as $b) {
            $b = intval($b);
            if (!dist_branch_belongs($b, $ctx['company_id'])) return dist_err('Branch not found.');
            $branch_ids[] = $b;
        }
        $branch_ids = array_values(array_unique($branch_ids));
    } else {
        $branch_ids = [$ctx['branch_id']];
    }

    // Optional photo: a new one replaces the old; remove_image clears it
    $image = (string) dist_p($request, 'image', '');
    if ($image !== '') {
        $image_id = dist_save_item_image($ctx['company_id'], $image, $data['name']);
        if (is_wp_error($image_id)) return dist_err($image_id->get_error_message());
        $data['image_id'] = $image_id;
    } elseif ($id && dist_p($request, 'remove_image')) {
        $data['image_id'] = 0;
    }

    // Opening stock must go to a branch that can use the item
    $opening = $id ? 0 : dist_qty(dist_p($request, 'opening_stock', 0));
    $stock_branch = $opening > 0 ? dist_branch_required($ctx, $request) : 0;
    if ($opening > 0 && !$stock_branch) return dist_err('Choose the branch for the opening stock.');
    if ($stock_branch && $branch_ids && !in_array($stock_branch, $branch_ids, true)) {
        return dist_err('The opening stock branch must be one of the branches this item is for.');
    }

    if ($id) {
        $wpdb->update(dist_t('items'), $data, ['id' => $id]);
        if (dist_is_super($ctx)) dist_set_item_branches($id, $branch_ids);
        if (isset($data['image_id']) && $old_image && $old_image !== $data['image_id']) dist_delete_receipt($old_image);
        return dist_ok(['id' => $id, 'message' => 'Item updated.']);
    }

    $data['company_id'] = $ctx['company_id'];
    $data['created_at'] = dist_now();
    if (!$wpdb->insert(dist_t('items'), $data)) {
        if (!empty($data['image_id'])) dist_delete_receipt($data['image_id']);
        return dist_err('Could not save the item.');
    }
    $item_id = (int) $wpdb->insert_id;
    dist_set_item_branches($item_id, $branch_ids);

    // Optional opening stock for the branch in scope
    if ($opening > 0) {
        dist_stock_change($ctx['company_id'], $stock_branch, $item_id, $opening, 'opening', $data['cost_price'], 0, 'Opening stock', $ctx['user_id']);
    }
    return dist_ok(['id' => $item_id, 'message' => 'Item created.']);
}

// $data: base64 image, with or without a data: prefix. Stored as a media attachment; returns its id.
function dist_save_item_image($company_id, $data, $item_name) {
    if (preg_match('#^data:image/[a-z0-9.+-]+;base64,#i', $data, $m)) $data = substr($data, strlen($m[0]));
    $bin = base64_decode(preg_replace('/\s+/', '', $data), true);
    if ($bin === false || strlen($bin) < 64) return new WP_Error('dist_item_image', 'The item image could not be read.');
    if (strlen($bin) > 3 * 1024 * 1024) return new WP_Error('dist_item_image', 'The item image must be smaller than 3 MB.');
    $info = @getimagesizefromstring($bin);
    $types = ['image/png' => 'png', 'image/jpeg' => 'jpg', 'image/webp' => 'webp'];
    if (!$info || !isset($types[$info['mime']])) return new WP_Error('dist_item_image', 'Please choose a JPG or PNG image.');

    $name = 'dist-item-' . $company_id . '-' . wp_generate_password(12, false) . '.' . $types[$info['mime']];
    $upload = wp_upload_bits($name, null, $bin);
    if (!empty($upload['error'])) return new WP_Error('dist_item_image', 'Could not save the image: ' . $upload['error']);
    $id = wp_insert_attachment([
        'post_mime_type' => $info['mime'],
        'post_title'     => mb_substr($item_name, 0, 150) . ' (item image)',
        'post_content'   => '',
        'post_status'    => 'inherit',
    ], $upload['file']);
    if (!$id || is_wp_error($id)) {
        wp_delete_file($upload['file']);
        return new WP_Error('dist_item_image', 'Could not save the image.');
    }
    return (int) $id;
}

function dist_item_image_url($id) {
    return $id ? (wp_get_attachment_url((int) $id) ?: '') : '';
}

/* ============================================================
 * STOCK
 * ============================================================ */

// Applies a stock change and logs it. Caller handles transactions.
function dist_stock_change($company_id, $branch_id, $item_id, $delta, $type, $unit_cost, $ref_id, $note, $user_id) {
    global $wpdb;
    $t = dist_t('stock');
    $now = dist_now();
    $wpdb->query($wpdb->prepare(
        "INSERT INTO $t (company_id, branch_id, item_id, qty, updated_at) VALUES (%d, %d, %d, %f, %s)
         ON DUPLICATE KEY UPDATE qty = qty + VALUES(qty), updated_at = VALUES(updated_at)",
        $company_id, $branch_id, $item_id, $delta, $now
    ));
    $balance = (float) $wpdb->get_var($wpdb->prepare(
        "SELECT qty FROM $t WHERE branch_id = %d AND item_id = %d", $branch_id, $item_id
    ));
    $wpdb->insert(dist_t('stock_moves'), [
        'company_id' => $company_id,
        'branch_id'  => $branch_id,
        'item_id'    => $item_id,
        'qty'        => $delta,
        'balance'    => $balance,
        'type'       => $type,
        'unit_cost'  => $unit_cost,
        'ref_id'     => $ref_id,
        'note'       => mb_substr($note, 0, 255),
        'user_id'    => $user_id,
        'created_at' => $now,
    ]);
    return $balance;
}

function dist_stock_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_scope($ctx, $request);

    $where = [['i.company_id = %d', $ctx['company_id']], ["i.status = %s", 'active']];
    if ($branch_id) $where[] = [dist_item_in_branch_sql($branch_id)];
    $cat = intval(dist_p($request, 'category_id', 0));
    if ($cat) $where[] = ['i.category_id = %d', $cat];
    $item = intval(dist_p($request, 'item_id', 0));
    if ($item) $where[] = ['i.id = %d', $item];
    $search = dist_text(dist_p($request, 'search', ''));
    if ($search) {
        $like = '%' . $wpdb->esc_like($search) . '%';
        $where[] = ['(i.name LIKE %s OR i.sku LIKE %s)', $like, $like];
    }

    $branches = $wpdb->get_results($wpdb->prepare(
        "SELECT id, name FROM " . dist_t('branches') . " WHERE company_id = %d" . ($branch_id ? " AND id = " . (int) $branch_id : "") . " ORDER BY name",
        $ctx['company_id']
    ));
    $branch_ids = array_map(function ($b) { return (int) $b->id; }, $branches);

    $items = $wpdb->get_results(
        "SELECT i.id, i.name, i.sku, i.unit, i.cost_price, i.sale_price, i.low_stock, i.category_id, c.name AS category_name
         FROM " . dist_t('items') . " i LEFT JOIN " . dist_t('categories') . " c ON c.id = i.category_id" .
        dist_where($where) . " ORDER BY i.name ASC"
    );

    $stock = [];
    if ($items && $branch_ids) {
        $ids = implode(',', array_map(function ($i) { return (int) $i->id; }, $items));
        $rows = $wpdb->get_results(
            "SELECT branch_id, item_id, qty FROM " . dist_t('stock') .
            " WHERE item_id IN ($ids) AND branch_id IN (" . implode(',', $branch_ids) . ")"
        );
        foreach ($rows as $r) $stock[(int) $r->item_id][(int) $r->branch_id] = (float) $r->qty;
    }

    $low_only = (bool) dist_p($request, 'low', false);
    $out = [];
    $totals = ['qty' => 0, 'cost_value' => 0, 'sale_value' => 0, 'low_count' => 0];
    foreach ($items as $i) {
        $per_branch = [];
        $sum = 0;
        $is_low = false;
        foreach ($branches as $b) {
            $q = $stock[(int) $i->id][(int) $b->id] ?? 0;
            $sum += $q;
            if ($q <= (float) $i->low_stock) $is_low = true;
            $per_branch[] = ['branch_id' => (int) $b->id, 'branch_name' => $b->name, 'qty' => dist_qty($q)];
        }
        if ($low_only && !$is_low) continue;
        if ($is_low) $totals['low_count']++;
        $totals['qty'] += $sum;
        $totals['cost_value'] += $sum * (float) $i->cost_price;
        $totals['sale_value'] += $sum * (float) $i->sale_price;
        $out[] = [
            'item_id'       => (int) $i->id,
            'name'          => $i->name,
            'sku'           => $i->sku,
            'unit'          => $i->unit,
            'category_id'   => (int) $i->category_id,
            'category_name' => $i->category_name ?: '',
            'cost_price'    => dist_money($i->cost_price),
            'sale_price'    => dist_money($i->sale_price),
            'low_stock'     => dist_qty($i->low_stock),
            'qty'           => dist_qty($sum),
            'is_low'        => $is_low,
            'branches'      => $per_branch,
        ];
    }
    $totals = array_map('dist_money', $totals);
    return dist_ok(['stock' => $out, 'totals' => $totals]);
}

function dist_stock_adjust($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_required($ctx, $request);
    if (!$branch_id) return dist_err('Choose a branch.');

    $item_id = intval(dist_p($request, 'item_id', 0));
    $item = $wpdb->get_row($wpdb->prepare(
        "SELECT * FROM " . dist_t('items') . " WHERE id = %d AND company_id = %d", $item_id, $ctx['company_id']
    ));
    if (!$item) return dist_err('Item not found.', 404);
    if (!dist_item_available($item_id, $branch_id)) return dist_err('This item is not available in this branch.');

    $type = dist_p($request, 'type', 'in'); // in | out | set
    $qty  = dist_qty(dist_p($request, 'qty', 0));
    $unit_cost = dist_money(dist_p($request, 'unit_cost', $item->cost_price));
    $note = dist_text(dist_p($request, 'note', ''), 255);

    $current = (float) $wpdb->get_var($wpdb->prepare(
        "SELECT qty FROM " . dist_t('stock') . " WHERE branch_id = %d AND item_id = %d", $branch_id, $item_id
    ));

    if ($type === 'set') {
        if ($qty < 0) return dist_err('Quantity cannot be negative.');
        $delta = $qty - $current;
        $move = 'adjust';
    } elseif ($type === 'out') {
        if ($qty <= 0) return dist_err('Enter a quantity.');
        if ($qty > $current) return dist_err('Only ' . dist_qty($current) . ' in stock.');
        $delta = -$qty;
        $move = 'out';
    } else {
        if ($qty <= 0) return dist_err('Enter a quantity.');
        $delta = $qty;
        $move = 'purchase';
    }
    if ($delta == 0) return dist_ok(['qty' => dist_qty($current), 'message' => 'No change.']);

    $balance = dist_stock_change($ctx['company_id'], $branch_id, $item_id, $delta, $move, $unit_cost, 0, $note, $ctx['user_id']);

    // Stock bought at a new price becomes the item's cost going forward
    if ($move === 'purchase' && dist_p($request, 'update_cost') && $unit_cost > 0) {
        $wpdb->update(dist_t('items'), ['cost_price' => $unit_cost, 'updated_at' => dist_now()], ['id' => $item_id]);
    }
    return dist_ok(['qty' => dist_qty($balance), 'message' => 'Stock updated.']);
}

/* ============================================================
 * DAMAGED STOCK
 *   Marking items damaged takes them out of the branch's stock and lists them as
 *   damaged stock (valued at the item's cost then). Each entry says where it happened:
 *   the warehouse (shop_id 0) or a shop, and optionally which supplier. An entry stays "damaged" until it is
 *   restored to stock (a mistake: the quantity goes back) or disposed of (thrown away /
 *   returned: it stays out of stock and leaves the damaged list), or damaged out to a vendor
 *   (status claimed): the vendor pays their value in cash, or it's deducted from what the
 *   branch owes them. Either way it shows on the vendor's sheet; stock doesn't change.
 * ============================================================ */

function dist_damage_statuses() { return ['damaged', 'restored', 'disposed', 'claimed']; }

function dist_find_damage($ctx, $id) {
    global $wpdb;
    $where = dist_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id']);
    $where[] = ['id = %d', $id];
    return $wpdb->get_row("SELECT * FROM " . dist_t('damages') . dist_where($where));
}

/*
  GET /damages
    branch_id, item_id, status (damaged | restored | disposed | claimed | blank = all), from,
    to (damage date), place (warehouse | shop | blank), shop_id, supplier_id, page.
  → damages (newest first), summary (entries, qty, value for these filters) and
    by_item: what is damaged right now (status damaged) per item, for these filters.
*/
function dist_damages_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_scope_parts($ctx, dist_branch_scope($ctx, $request), 'd');
    $item = intval(dist_p($request, 'item_id', 0));
    if ($item) $where[] = ['d.item_id = %d', $item];
    $from = dist_date_param(dist_p($request, 'from'));
    $to   = dist_date_param(dist_p($request, 'to'));
    if ($from) $where[] = ['d.damage_date >= %s', $from];
    if ($to)   $where[] = ['d.damage_date <= %s', $to];
    $place = dist_p($request, 'place', '');
    if ($place === 'warehouse') $where[] = ['d.shop_id = 0'];
    if ($place === 'shop') $where[] = ['d.shop_id > 0'];
    if ($sh = intval(dist_p($request, 'shop_id', 0))) $where[] = ['d.shop_id = %d', $sh];
    if ($su = intval(dist_p($request, 'supplier_id', 0))) $where[] = ['d.supplier_id = %d', $su];
    $base = $where;
    $status = dist_p($request, 'status', '');
    if (in_array($status, dist_damage_statuses(), true)) $where[] = ['d.status = %s', $status];

    $page = dist_page($request);
    $offset = ($page - 1) * DIST_PER_PAGE;
    $join = " FROM " . dist_t('damages') . " d JOIN " . dist_t('items') . " i ON i.id = d.item_id";
    $rows = $wpdb->get_results(
        "SELECT d.*, i.name AS item_name, i.unit, i.sku, dc.settle AS claim_settle, dc.claim_date, v.name AS claim_vendor, sh.name AS shop_name, sh.area AS shop_area" . $join .
        " LEFT JOIN " . dist_t('damage_claims') . " dc ON dc.id = d.claim_id LEFT JOIN " . dist_t('vendors') . " v ON v.id = dc.vendor_id" .
        " LEFT JOIN " . dist_t('shops') . " sh ON sh.id = d.shop_id" . dist_where($where) .
        " ORDER BY d.damage_date DESC, d.id DESC LIMIT " . DIST_PER_PAGE . " OFFSET $offset"
    );
    $sum = $wpdb->get_row("SELECT COUNT(*) AS n, COALESCE(SUM(d.qty),0) AS qty, COALESCE(SUM(d.qty * d.unit_cost),0) AS value" . $join . dist_where($where));

    // Damaged right now, per item (ignores the status filter)
    $now = array_merge($base, [['d.status = %s', 'damaged']]);
    $by_item = $wpdb->get_results(
        "SELECT d.item_id, i.name AS item_name, i.unit, SUM(d.qty) AS qty, SUM(d.qty * d.unit_cost) AS value, COUNT(*) AS entries" .
        $join . dist_where($now) . " GROUP BY d.item_id, i.name, i.unit ORDER BY value DESC LIMIT 200"
    );
    $names = dist_branch_names($ctx['company_id']);
    return dist_ok([
        'damages' => array_map(function ($d) use ($names) {
            return [
                'id' => (int) $d->id, 'item_id' => (int) $d->item_id, 'item_name' => $d->item_name, 'unit' => $d->unit, 'sku' => $d->sku,
                'branch_id' => (int) $d->branch_id, 'branch_name' => $names[(int) $d->branch_id] ?? '',
                'qty' => dist_qty($d->qty), 'unit_cost' => dist_money($d->unit_cost), 'value' => dist_money($d->qty * $d->unit_cost),
                'reason' => $d->reason, 'note' => $d->note, 'damage_date' => $d->damage_date, 'status' => $d->status,
                'by' => dist_user_name($d->created_by), 'created_at' => $d->created_at,
                'resolved_by' => dist_user_name($d->resolved_by), 'resolved_at' => $d->resolved_at, 'resolved_note' => $d->resolved_note,
                'claim_id' => (int) $d->claim_id, 'claim_vendor' => $d->claim_vendor ?: '', 'claim_settle' => $d->claim_settle ?: '',
                'shop_id' => (int) $d->shop_id, 'shop_name' => $d->shop_name ?: '', 'shop_area' => $d->shop_area ?: '',
                'supplier_id' => (int) $d->supplier_id, 'supplier_name' => $d->supplier_id ? dist_user_name($d->supplier_id) : '',
            ];
        }, $rows),
        'summary' => ['entries' => (int) $sum->n, 'qty' => dist_qty($sum->qty), 'value' => dist_money($sum->value)],
        'by_item' => array_map(function ($r) {
            return ['item_id' => (int) $r->item_id, 'item_name' => $r->item_name, 'unit' => $r->unit,
                'qty' => dist_qty($r->qty), 'value' => dist_money($r->value), 'entries' => (int) $r->entries];
        }, $by_item),
        'page' => $page,
        'has_more' => count($rows) === DIST_PER_PAGE,
    ]);
}

/*
  POST /damages/save — mark stock damaged
    branch_id (head office), item_id, qty, reason, note, damage_date (default today),
    shop_id (0 = in the warehouse), supplier_id (optional) — both from that branch
*/
function dist_damages_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_required($ctx, $request);
    if (!$branch_id) return dist_err('Choose a branch.');
    $item = $wpdb->get_row($wpdb->prepare(
        "SELECT * FROM " . dist_t('items') . " WHERE id = %d AND company_id = %d", intval(dist_p($request, 'item_id', 0)), $ctx['company_id']
    ));
    if (!$item) return dist_err('Choose the item.');
    if (!dist_item_available($item->id, $branch_id)) return dist_err('This item is not available in this branch.');
    $qty = dist_qty(dist_p($request, 'qty', 0));
    if ($qty <= 0) return dist_err('Enter the damaged quantity.');
    $date = dist_date_param(dist_p($request, 'damage_date', '')) ?: dist_today();
    if ($date > dist_today()) return dist_err('The date cannot be in the future.');
    $reason = dist_text(dist_p($request, 'reason', ''), 100) ?: 'Damaged';
    $note = dist_text(dist_p($request, 'note', ''), 255);
    $shop_id = intval(dist_p($request, 'shop_id', 0));
    if ($shop_id) {
        $shop = dist_find_shop($ctx, $shop_id);
        if (!$shop || (int) $shop->branch_id !== $branch_id) return dist_err("That shop is not in this branch.");
    }
    $supplier_id = dist_shop_supplier($ctx, dist_p($request, 'supplier_id', 0), $branch_id);
    if ($supplier_id === null) return dist_err('That order booker is not in this branch.');

    $wpdb->query('START TRANSACTION');
    $have = (float) $wpdb->get_var($wpdb->prepare(
        "SELECT qty FROM " . dist_t('stock') . " WHERE branch_id = %d AND item_id = %d FOR UPDATE", $branch_id, $item->id
    ));
    if ($qty > $have + 0.0005) {
        $wpdb->query('ROLLBACK');
        return dist_err('Only ' . dist_qty($have) . ' ' . $item->unit . ' in stock.');
    }
    $wpdb->insert(dist_t('damages'), [
        'company_id' => $ctx['company_id'], 'branch_id' => $branch_id, 'item_id' => (int) $item->id, 'qty' => $qty,
        'unit_cost' => dist_money($item->cost_price), 'reason' => $reason, 'note' => $note, 'damage_date' => $date,
        'status' => 'damaged', 'shop_id' => $shop_id, 'supplier_id' => $supplier_id,
        'created_by' => $ctx['user_id'], 'created_at' => dist_now(),
    ]);
    $id = (int) $wpdb->insert_id;
    if (!$id) {
        $wpdb->query('ROLLBACK');
        return dist_err('Could not save. Please try again.', 500);
    }
    $where_note = $shop_id ? 'at ' . $shop->name : '';
    dist_stock_change($ctx['company_id'], $branch_id, (int) $item->id, -$qty, 'damage', $item->cost_price, $id,
        implode(' · ', array_filter([$reason, $where_note, $note])), $ctx['user_id']);
    $wpdb->query('COMMIT');
    return dist_ok(['id' => $id, 'message' => dist_qty($qty) . ' ' . $item->unit . ' moved to damaged stock.']);
}

/*
  POST /damages/resolve
    id, action: restore (back into stock) | dispose (stays out of stock), note
*/
function dist_damages_resolve($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $d = dist_find_damage($ctx, intval(dist_p($request, 'id', 0)));
    if (!$d) return dist_err('Not found.', 404);
    if ($d->status !== 'damaged') return dist_err('This entry is already ' . $d->status . '.');
    $action = dist_p($request, 'action', '');
    if (!in_array($action, ['restore', 'dispose'], true)) return dist_err('Choose restore or dispose.');
    $note = dist_text(dist_p($request, 'note', ''), 255);

    $wpdb->query('START TRANSACTION');
    $changed = $wpdb->query($wpdb->prepare(
        "UPDATE " . dist_t('damages') . " SET status = %s, resolved_by = %d, resolved_at = %s, resolved_note = %s WHERE id = %d AND status = 'damaged'",
        $action === 'restore' ? 'restored' : 'disposed', $ctx['user_id'], dist_now(), $note, $d->id
    ));
    if (!$changed) {
        $wpdb->query('ROLLBACK');
        return dist_err('This entry was already changed.');
    }
    if ($action === 'restore') {
        dist_stock_change($d->company_id, $d->branch_id, $d->item_id, (float) $d->qty, 'damage_return', $d->unit_cost, $d->id, 'Restored from damaged' . ($note ? ' · ' . $note : ''), $ctx['user_id']);
    }
    $wpdb->query('COMMIT');
    return dist_ok(['message' => $action === 'restore' ? 'Restored to stock.' : 'Marked disposed.']);
}

/*
  POST /damages/claim — damage out to a vendor
    ids: damaged entries (all from one branch, still "damaged"), vendor_id,
    amount (default: their cost value), settle: cash | deduct, date, note
  The entries leave the damaged list (status claimed); stock doesn't change.
*/
function dist_damages_claim($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $ids = array_values(array_unique(array_filter(array_map('intval', (array) dist_p($request, 'ids', [])))));
    if (!$ids) return dist_err('Choose the damaged items.');
    $vendor = dist_find_vendor($ctx, intval(dist_p($request, 'vendor_id', 0)));
    if (!$vendor) return dist_err('Choose the vendor.');
    $settle = dist_p($request, 'settle', '') === 'deduct' ? 'deduct' : 'cash';
    $date = dist_date_param(dist_p($request, 'date', '')) ?: dist_today();
    if ($date > dist_today()) return dist_err('The date cannot be in the future.');
    $note = dist_text(dist_p($request, 'note', ''), 255);

    $where = dist_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id']);
    $where[] = ['id IN (' . implode(',', $ids) . ')'];
    $wpdb->query('START TRANSACTION');
    $rows = $wpdb->get_results("SELECT * FROM " . dist_t('damages') . dist_where($where) . " FOR UPDATE");
    if (count($rows) !== count($ids)) { $wpdb->query('ROLLBACK'); return dist_err('Some damaged items were not found.'); }
    $branch_id = (int) $rows[0]->branch_id;
    $value = 0;
    foreach ($rows as $d) {
        if ($d->status !== 'damaged') { $wpdb->query('ROLLBACK'); return dist_err('Some items are no longer damaged (already restored, disposed or damaged out).'); }
        if ((int) $d->branch_id !== $branch_id) { $wpdb->query('ROLLBACK'); return dist_err('Choose damaged items from one branch at a time.'); }
        $value += (float) $d->qty * (float) $d->unit_cost;
    }
    $value = dist_money($value);
    $raw = dist_p($request, 'amount', '');
    $amount = is_numeric($raw) ? dist_money($raw) : $value;
    if ($amount <= 0) { $wpdb->query('ROLLBACK'); return dist_err('Enter the amount.'); }

    $wpdb->insert(dist_t('damage_claims'), [
        'company_id' => $ctx['company_id'], 'branch_id' => $branch_id, 'vendor_id' => (int) $vendor->id,
        'amount' => $amount, 'cost_value' => $value, 'settle' => $settle, 'claim_date' => $date, 'note' => $note,
        'created_by' => $ctx['user_id'], 'created_at' => dist_now(),
    ]);
    $claim_id = (int) $wpdb->insert_id;
    if (!$claim_id) { $wpdb->query('ROLLBACK'); return dist_err('Could not save. Please try again.', 500); }
    $wpdb->query($wpdb->prepare(
        "UPDATE " . dist_t('damages') . " SET status = 'claimed', claim_id = %d, resolved_by = %d, resolved_at = %s, resolved_note = %s WHERE id IN (" . implode(',', $ids) . ")",
        $claim_id, $ctx['user_id'], dist_now(), 'Damaged out to ' . $vendor->name
    ));
    $wpdb->query('COMMIT');
    return dist_ok(['id' => $claim_id, 'message' => count($ids) . ' damaged entr' . (count($ids) === 1 ? 'y' : 'ies') . ' damaged out to ' . $vendor->name . ($settle === 'deduct' ? ' (deducted from what you owe).' : ' (cash received).')]);
}

function dist_stock_moves($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_scope($ctx, $request);
    $where = dist_scope_parts($ctx, $branch_id, 'm');
    $item = intval(dist_p($request, 'item_id', 0));
    if ($item) $where[] = ['m.item_id = %d', $item];
    $where = array_merge($where, dist_date_parts($request, 'm.created_at'));

    $page = dist_page($request);
    $offset = ($page - 1) * DIST_PER_PAGE;
    $rows = $wpdb->get_results(
        "SELECT m.*, i.name AS item_name, i.unit, b.name AS branch_name
         FROM " . dist_t('stock_moves') . " m
         JOIN " . dist_t('items') . " i ON i.id = m.item_id
         JOIN " . dist_t('branches') . " b ON b.id = m.branch_id" .
        dist_where($where) . " ORDER BY m.id DESC LIMIT " . DIST_PER_PAGE . " OFFSET $offset"
    );
    return dist_ok([
        'moves' => array_map(function ($m) {
            return [
                'id' => (int) $m->id, 'item_id' => (int) $m->item_id, 'item_name' => $m->item_name, 'unit' => $m->unit,
                'branch_name' => $m->branch_name, 'qty' => dist_qty($m->qty), 'balance' => dist_qty($m->balance),
                'type' => $m->type, 'unit_cost' => dist_money($m->unit_cost), 'ref_id' => (int) $m->ref_id,
                'note' => $m->note, 'user_name' => dist_user_name($m->user_id), 'created_at' => $m->created_at,
            ];
        }, $rows),
        'page' => $page,
        'has_more' => count($rows) === DIST_PER_PAGE,
    ]);
}

/* ============================================================
 * SHOPS & CREDIT
 * ============================================================ */

// A payment taken with an order that is still pending waits for the order: it counts
// once the order is confirmed (both hit the balance together) or cancelled (it stays
// as an advance). Collection reports count it on the day the cash was received.
function dist_payment_counts_sql($p_alias = 'p') {
    return "($p_alias.order_id = 0 OR NOT EXISTS (SELECT 1 FROM " . dist_t('orders') .
        " po WHERE po.id = $p_alias.order_id AND po.status = 'pending'))";
}

// Outstanding balance per shop: billed − paid, where billed = the opening balance carried
// over from the old software (head office sets it; negative = advance) + confirmed/delivered
// orders. Every balance (credits, ledger, dashboard, credit limit) goes through this.
function dist_shop_balance_sql() {
    $o = dist_t('orders');
    $p = dist_t('payments');
    return "(s.opening_balance + COALESCE((SELECT SUM(o.total) FROM $o o WHERE o.shop_id = s.id AND o.status IN ('confirmed','delivered')), 0)) AS billed,
            COALESCE((SELECT SUM(p.amount) FROM $p p WHERE p.shop_id = s.id AND " . dist_payment_counts_sql('p') . "), 0) AS paid,
            (SELECT MAX(p2.paid_at) FROM $p p2 WHERE p2.shop_id = s.id) AS last_payment";
}

// Which shops this user may see: scoped to the branch, and to their own for a supplier
function dist_shop_scope_parts($ctx, $branch_id, $alias = 's') {
    $parts = dist_scope_parts($ctx, $branch_id, $alias);
    if (dist_is_supplier($ctx)) $parts[] = ["$alias.supplier_id = %d", $ctx['user_id']];
    return $parts;
}

// Supplier a shop may be assigned to: one in $branch_id (0 = branch-level), or null
function dist_shop_supplier($ctx, $supplier_id, $branch_id) {
    $supplier_id = intval($supplier_id);
    if (!$supplier_id) return 0;
    $u = get_userdata($supplier_id);
    if (!$u || dist_user_role($u) !== 'distributor_supplier'
        || intval(get_user_meta($supplier_id, 'dist_company_id', true)) !== $ctx['company_id']
        || intval(get_user_meta($supplier_id, 'dist_branch_id', true)) !== (int) $branch_id) return null;
    return $supplier_id;
}

function dist_shop_row($s, $branch_names) {
    $billed = (float) $s->billed;
    $paid = (float) $s->paid;
    return [
        'id'           => (int) $s->id,
        'name'         => $s->name,
        'owner_name'   => $s->owner_name,
        'phone'        => $s->phone,
        'address'      => $s->address,
        'area'         => $s->area,
        'credit_limit' => dist_money($s->credit_limit),
        'status'       => $s->status,
        'branch_id'    => (int) $s->branch_id,
        'branch_name'  => $branch_names[(int) $s->branch_id] ?? '',
        'supplier_id'  => (int) $s->supplier_id, // 0 = branch-level
        'supplier_name'=> $s->supplier_id ? dist_user_name($s->supplier_id) : '',
        'opening_balance' => dist_money($s->opening_balance),
        'opening_date'    => $s->opening_date,
        'opening_note'    => $s->opening_note,
        'billed'       => dist_money($billed), // includes the opening balance
        'orders_billed'=> dist_money($billed - (float) $s->opening_balance),
        'paid'         => dist_money($paid),
        'balance'      => dist_money($billed - $paid),
        'last_payment' => $s->last_payment,
    ];
}

function dist_shops_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_scope($ctx, $request);
    $where = dist_shop_scope_parts($ctx, $branch_id, 's');
    $search = dist_text(dist_p($request, 'search', ''));
    if ($search) {
        $like = '%' . $wpdb->esc_like($search) . '%';
        $where[] = ['(s.name LIKE %s OR s.owner_name LIKE %s OR s.phone LIKE %s OR s.area LIKE %s)', $like, $like, $like, $like];
    }
    if (dist_is_supplier($ctx)) $where[] = ['s.status = %s', 'active'];
    // Admins: one supplier's shops (supplier_id), or the branch-level ones (supplier_id = -1)
    if (!dist_is_supplier($ctx) && dist_p($request, 'supplier_id', '') !== '' && dist_p($request, 'supplier_id', '') !== null) {
        $sf = intval(dist_p($request, 'supplier_id'));
        if ($sf > 0) $where[] = ['s.supplier_id = %d', $sf];
        elseif ($sf === -1) $where[] = ['s.supplier_id = 0'];
    }

    $rows = $wpdb->get_results(
        "SELECT s.*, " . dist_shop_balance_sql() . " FROM " . dist_t('shops') . " s" .
        dist_where($where) . " ORDER BY s.name ASC LIMIT 1000"
    );
    $names = dist_branch_names($ctx['company_id']);
    return dist_ok(['shops' => array_map(function ($s) use ($names) { return dist_shop_row($s, $names); }, $rows)]);
}

function dist_find_shop($ctx, $shop_id) {
    global $wpdb;
    $where = dist_shop_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id'], 's');
    $where[] = ['s.id = %d', $shop_id];
    return $wpdb->get_row(
        "SELECT s.*, " . dist_shop_balance_sql() . " FROM " . dist_t('shops') . " s" . dist_where($where)
    );
}

function dist_shops_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $id = intval(dist_p($request, 'id', 0));
    $data = [
        'name'       => dist_text(dist_p($request, 'name', '')),
        'owner_name' => dist_text(dist_p($request, 'owner_name', '')),
        'phone'      => dist_text(dist_p($request, 'phone', ''), 50),
        'address'    => dist_text(dist_p($request, 'address', ''), 255),
        'area'       => dist_text(dist_p($request, 'area', '')),
    ];
    if (!$data['name']) return dist_err('Enter the shop name.');
    if (!dist_is_supplier($ctx)) {
        $data['credit_limit'] = max(0, dist_money(dist_p($request, 'credit_limit', 0)));
        $data['status'] = dist_p($request, 'status', '') === 'inactive' ? 'inactive' : 'active';
    }

    if ($id) {
        $shop = dist_find_shop($ctx, $id);
        if (!$shop) return dist_err('Shop not found.', 404);
        // Admins may move the shop to another supplier of its branch, or to the branch
        if (!dist_is_supplier($ctx) && dist_p($request, 'supplier_id', null) !== null) {
            $sup = dist_shop_supplier($ctx, dist_p($request, 'supplier_id'), $shop->branch_id);
            if ($sup === null) return dist_err('That order booker is not in this shop\'s branch.');
            $data['supplier_id'] = $sup;
        }
        $wpdb->update(dist_t('shops'), $data, ['id' => $id]);
        return dist_ok(['id' => $id, 'message' => 'Shop updated.']);
    }

    $branch_id = dist_branch_required($ctx, $request);
    if (!$branch_id) return dist_err('Choose a branch.');
    // A supplier's shop is theirs; an admin assigns it to a supplier or keeps it branch-level
    if (dist_is_supplier($ctx)) {
        $data['supplier_id'] = $ctx['user_id'];
    } else {
        $sup = dist_shop_supplier($ctx, dist_p($request, 'supplier_id', 0), $branch_id);
        if ($sup === null) return dist_err('That order booker is not in this branch.');
        $data['supplier_id'] = $sup;
    }
    $data += [
        'company_id' => $ctx['company_id'],
        'branch_id'  => $branch_id,
        'created_by' => $ctx['user_id'],
        'created_at' => dist_now(),
    ];
    // Head office adding a shop from the old software can bring its balance in one go
    // (later changes go through /shops/opening-balance)
    $opening = dist_is_super($ctx) && is_numeric(dist_p($request, 'opening_balance', '')) ? dist_money(dist_p($request, 'opening_balance')) : 0;
    if (abs($opening) >= 0.01) {
        $data += [
            'opening_balance' => $opening,
            'opening_date'    => dist_date_param(dist_p($request, 'opening_date', '')) ?: dist_today(),
            'opening_note'    => dist_text(dist_p($request, 'opening_note', ''), 255),
            'opening_by'      => $ctx['user_id'],
            'opening_at'      => dist_now(),
        ];
    }
    $wpdb->insert(dist_t('shops'), $data);
    return dist_ok(['id' => (int) $wpdb->insert_id, 'message' => 'Shop added.']);
}

/*
  POST /shops/opening-balance (head office only)
    shop_id, amount (what the shop owed in the old software; negative = advance),
    date (as of, default today), note. Setting 0 removes it.
*/
function dist_shop_opening_balance($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $shop = dist_find_shop($ctx, intval(dist_p($request, 'shop_id', 0)));
    if (!$shop) return dist_err('Shop not found.', 404);
    $raw = trim((string) dist_p($request, 'amount', ''));
    if ($raw === '' || !is_numeric($raw)) return dist_err('Enter the opening balance (0 to remove it).');
    $amount = dist_money($raw);
    $date = dist_date_param(dist_p($request, 'date', '')) ?: dist_today();
    $wpdb->update(dist_t('shops'), [
        'opening_balance' => $amount,
        'opening_date'    => abs($amount) >= 0.01 ? $date : null,
        'opening_note'    => dist_text(dist_p($request, 'note', ''), 255),
        'opening_by'      => $ctx['user_id'],
        'opening_at'      => dist_now(),
    ], ['id' => $shop->id]);
    return dist_ok(['message' => abs($amount) >= 0.01 ? 'Opening balance saved.' : 'Opening balance removed.']);
}

function dist_shop_ledger($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $shop = dist_find_shop($ctx, intval(dist_p($request, 'shop_id', 0)));
    if (!$shop) return dist_err('Shop not found.', 404);

    $orders = $wpdb->get_results($wpdb->prepare(
        "SELECT id, order_no, total, status, supplier_id, created_at, confirmed_at FROM " . dist_t('orders') .
        " WHERE shop_id = %d AND status IN ('confirmed','delivered')", $shop->id
    ));
    $payments = $wpdb->get_results($wpdb->prepare(
        "SELECT p.id, p.amount, p.method, p.note, p.collected_by, p.paid_at, p.created_at, p.order_id FROM " . dist_t('payments') .
        " p WHERE p.shop_id = %d AND " . dist_payment_counts_sql('p'), $shop->id
    ));

    $entries = [];
    foreach ($orders as $o) {
        $entries[] = [
            'type' => 'order', 'id' => (int) $o->id, 'ref' => $o->order_no, 'debit' => dist_money($o->total), 'credit' => 0,
            'date' => $o->confirmed_at ?: $o->created_at, 'by' => dist_user_name($o->supplier_id), 'note' => $o->status,
        ];
    }
    foreach ($payments as $p) {
        $entries[] = [
            'type' => 'payment', 'id' => (int) $p->id, 'ref' => ucfirst($p->method), 'debit' => 0, 'credit' => dist_money($p->amount),
            'date' => $p->paid_at . ' ' . substr($p->created_at, 11), 'by' => dist_user_name($p->collected_by), 'note' => $p->note,
        ];
    }
    usort($entries, function ($a, $b) { return strcmp($a['date'], $b['date']) ?: ($a['type'] === 'order' ? -1 : 1); });

    // The balance brought over from the old software always comes first
    $opening = (float) $shop->opening_balance;
    if (abs($opening) >= 0.01) {
        array_unshift($entries, [
            'type' => 'opening', 'id' => (int) $shop->id, 'ref' => 'Opening balance',
            'debit' => $opening > 0 ? dist_money($opening) : 0, 'credit' => $opening < 0 ? dist_money(-$opening) : 0,
            'date' => $shop->opening_date ?: substr($shop->created_at, 0, 10),
            'by' => dist_user_name($shop->opening_by), 'note' => $shop->opening_note,
        ]);
    }
    $bal = 0;
    foreach ($entries as &$e) {
        $bal += $e['debit'] - $e['credit'];
        $e['balance'] = dist_money($bal);
    }
    unset($e);

    return dist_ok([
        'shop'    => dist_shop_row($shop, dist_branch_names($ctx['company_id'])),
        'entries' => array_reverse($entries), // newest first
    ]);
}

function dist_credits($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_scope($ctx, $request);
    $where = dist_shop_scope_parts($ctx, $branch_id, 's');
    $search = dist_text(dist_p($request, 'search', ''));
    if ($search) {
        $like = '%' . $wpdb->esc_like($search) . '%';
        $where[] = ['(s.name LIKE %s OR s.owner_name LIKE %s OR s.phone LIKE %s OR s.area LIKE %s)', $like, $like, $like, $like];
    }
    $rows = $wpdb->get_results(
        "SELECT * FROM (SELECT s.*, " . dist_shop_balance_sql() . " FROM " . dist_t('shops') . " s" . dist_where($where) . ") x
         WHERE ABS(x.billed - x.paid) >= 0.01 ORDER BY (x.billed - x.paid) DESC LIMIT 1000"
    );
    $names = dist_branch_names($ctx['company_id']);
    $shops = array_map(function ($s) use ($names) { return dist_shop_row($s, $names); }, $rows);
    $totals = ['billed' => 0, 'paid' => 0, 'balance' => 0];
    foreach ($shops as $s) {
        $totals['billed'] += $s['billed'];
        $totals['paid'] += $s['paid'];
        $totals['balance'] += $s['balance'];
    }
    return dist_ok(['shops' => $shops, 'totals' => array_map('dist_money', $totals)]);
}

/* ============================================================
 * ORDERS
 * ============================================================ */

function dist_order_statuses() { return ['pending', 'confirmed', 'delivered', 'cancelled']; }

function dist_order_row($o, $branch_names = null) {
    $row = [
        'id'            => (int) $o->id,
        'order_no'      => $o->order_no,
        'status'        => $o->status,
        'branch_id'     => (int) $o->branch_id,
        'branch_name'   => $branch_names ? ($branch_names[(int) $o->branch_id] ?? '') : '',
        'shop_id'       => (int) $o->shop_id,
        'shop_name'     => $o->shop_name ?? '',
        'shop_area'     => $o->shop_area ?? '',
        'supplier_id'   => (int) $o->supplier_id,
        'supplier_name' => dist_user_name($o->supplier_id),
        'subtotal'       => dist_money($o->subtotal),
        'items_discount' => dist_money($o->items_discount),
        'discount_type'  => $o->discount_type,
        'discount_value' => dist_money($o->discount_value),
        'discount'       => dist_money($o->discount),
        'tax_type'       => $o->tax_type,
        'tax_value'      => dist_money($o->tax_value),
        'tax_amount'     => dist_money($o->tax_amount),
        'service_type'   => $o->service_type,
        'service_value'  => dist_money($o->service_value),
        'service_amount' => dist_money($o->service_amount),
        'total'          => dist_money($o->total),
        'item_count'    => isset($o->item_count) ? (int) $o->item_count : null,
        'note'          => $o->note,
        'cancel_reason' => $o->cancel_reason,
        'created_at'    => $o->created_at,
        'confirmed_at'  => $o->confirmed_at,
        'delivered_at'  => $o->delivered_at,
    ];
    if (dist_can_see_profit(dist_ctx())) {
        $row['cost_total'] = dist_money($o->cost_total);
        $row['profit'] = in_array($o->status, ['confirmed', 'delivered'], true) ? dist_money($o->total - $o->tax_amount - $o->cost_total) : null;
    }
    return $row;
}

function dist_orders_where($ctx, $request, $alias = 'o') {
    $branch_id = dist_branch_scope($ctx, $request);
    $where = dist_scope_parts($ctx, $branch_id, $alias);
    if (dist_is_supplier($ctx)) {
        $where[] = ["$alias.supplier_id = %d", $ctx['user_id']];
    } else {
        $sup = intval(dist_p($request, 'supplier_id', 0));
        if ($sup) $where[] = ["$alias.supplier_id = %d", $sup];
    }
    $status = dist_p($request, 'status', '');
    if ($status === 'sales') {
        $where[] = ["$alias.status IN ('confirmed','delivered')"];
    } elseif (in_array($status, dist_order_statuses(), true)) {
        $where[] = ["$alias.status = %s", $status];
    }
    $shop = intval(dist_p($request, 'shop_id', 0));
    if ($shop) $where[] = ["$alias.shop_id = %d", $shop];
    return array_merge($where, dist_date_parts($request, "$alias.created_at"));
}

function dist_orders_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_orders_where($ctx, $request);
    $search = dist_text(dist_p($request, 'search', ''));
    if ($search) {
        $like = '%' . $wpdb->esc_like($search) . '%';
        $where[] = ['(o.order_no LIKE %s OR s.name LIKE %s)', $like, $like];
    }
    $page = dist_page($request);
    $offset = ($page - 1) * DIST_PER_PAGE;
    $from = " FROM " . dist_t('orders') . " o LEFT JOIN " . dist_t('shops') . " s ON s.id = o.shop_id" . dist_where($where);

    $rows = $wpdb->get_results(
        "SELECT o.*, s.name AS shop_name, s.area AS shop_area,
                (SELECT COUNT(*) FROM " . dist_t('order_items') . " oi WHERE oi.order_id = o.id) AS item_count" .
        $from . " ORDER BY o.id DESC LIMIT " . DIST_PER_PAGE . " OFFSET $offset"
    );
    $summary = $wpdb->get_row("SELECT COUNT(*) AS count, COALESCE(SUM(o.total),0) AS total" . $from);
    $pending = (int) $wpdb->get_var(
        "SELECT COUNT(*) FROM " . dist_t('orders') . " o" .
        dist_where(array_merge(dist_scope_parts($ctx, dist_branch_scope($ctx, $request), 'o'),
            [['o.status = %s', 'pending']],
            dist_is_supplier($ctx) ? [['o.supplier_id = %d', $ctx['user_id']]] : []))
    );

    $names = dist_branch_names($ctx['company_id']);
    return dist_ok([
        'orders'   => array_map(function ($o) use ($names) { return dist_order_row($o, $names); }, $rows),
        'page'     => $page,
        'has_more' => count($rows) === DIST_PER_PAGE,
        'count'    => (int) $summary->count,
        'total'    => dist_money($summary->total),
        'pending'  => $pending,
    ]);
}

function dist_find_order($ctx, $order_id, $lock = false) {
    global $wpdb;
    $where = dist_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id'], 'o');
    $where[] = ['o.id = %d', $order_id];
    if (dist_is_supplier($ctx)) $where[] = ['o.supplier_id = %d', $ctx['user_id']];
    return $wpdb->get_row(
        "SELECT o.*, s.name AS shop_name, s.area AS shop_area, s.phone AS shop_phone, s.address AS shop_address
         FROM " . dist_t('orders') . " o LEFT JOIN " . dist_t('shops') . " s ON s.id = o.shop_id" .
        dist_where($where) . ($lock ? " FOR UPDATE" : "")
    );
}

function dist_order_items($order_id) {
    global $wpdb;
    return $wpdb->get_results($wpdb->prepare(
        "SELECT * FROM " . dist_t('order_items') . " WHERE order_id = %d ORDER BY id", $order_id
    ));
}

function dist_order_view($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $o = dist_find_order($ctx, intval(dist_p($request, 'id', 0)));
    if (!$o) return dist_err('Order not found.', 404);
    $row = dist_order_row($o, dist_branch_names($ctx['company_id']));
    $row['shop_phone'] = $o->shop_phone;
    $row['shop_address'] = $o->shop_address;
    // Branch address/phone go on the printed bill
    $branch = $wpdb->get_row($wpdb->prepare("SELECT location, phone FROM " . dist_t('branches') . " WHERE id = %d", $o->branch_id));
    $row['branch_location'] = $branch ? $branch->location : '';
    $row['branch_phone'] = $branch ? $branch->phone : '';
    $row['confirmed_by'] = dist_user_name($o->confirmed_by);
    $hide_cost = !dist_can_see_profit($ctx);
    $row['items'] = array_map(function ($i) use ($hide_cost) {
        $r = [
            'id' => (int) $i->id, 'item_id' => (int) $i->item_id, 'name' => $i->item_name, 'unit' => $i->unit,
            'qty' => dist_qty($i->qty), 'price' => dist_money($i->price), 'gross' => dist_money($i->gross ?: $i->qty * $i->price),
            'list_price' => dist_money($i->list_price > 0 ? $i->list_price : $i->price),
            'discount_type' => $i->discount_type, 'discount_value' => dist_money($i->discount_value),
            'discount_amount' => dist_money($i->discount_amount), 'line_total' => dist_money($i->line_total),
        ];
        if (!$hide_cost) $r['cost'] = dist_money($i->cost);
        return $r;
    }, dist_order_items($o->id));

    // Shop balance helps the admin decide before confirming
    $shop = dist_find_shop(array_merge($ctx, ['role' => 'distributor_superadmin']), $o->shop_id);
    $row['shop_balance'] = $shop ? dist_money($shop->billed - $shop->paid) : 0;
    $row['shop_credit_limit'] = $shop ? dist_money($shop->credit_limit) : 0;

    $pays = $wpdb->get_results($wpdb->prepare(
        "SELECT id, amount, method, note, collected_by, paid_at FROM " . dist_t('payments') . " WHERE order_id = %d ORDER BY id", $o->id
    ));
    $row['payments'] = array_map(function ($p) {
        return ['id' => (int) $p->id, 'amount' => dist_money($p->amount), 'method' => $p->method, 'note' => $p->note,
                'collector_name' => dist_user_name($p->collected_by), 'paid_at' => $p->paid_at];
    }, $pays);
    $row['paid'] = dist_money(array_sum(array_column($row['payments'], 'amount')));
    $row['due'] = dist_money($o->total - $row['paid']);
    return dist_ok(['order' => $row]);
}

/*
 * Order pricing (the app's services/pricing.js mirrors this — keep them in sync)
 *   line:   gross = qty × price;  discount = fixed amount off the line, or % of gross (≤ gross)
 *           line_total = gross − discount
 *   order:  subtotal = Σ line_total
 *           discount = fixed or % of subtotal (≤ subtotal)
 *           taxable  = subtotal − discount
 *           tax      = fixed or % of taxable
 *           service  = fixed or % of taxable
 *           total    = taxable + tax + service   (what the shop owes)
 *   Tax is collected for the government, so sales/profit reports use total − tax.
 */
function dist_adj_type($t) {
    return $t === 'percent' ? 'percent' : 'fixed';
}

// Amount for a fixed/percent adjustment on $base; $cap limits discounts to the base
function dist_adj_amount($base, $type, $value, $cap = false) {
    $value = max(0, (float) $value);
    $amount = $type === 'percent' ? $base * min($value, $cap ? 100 : 1000) / 100 : $value;
    if ($cap) $amount = min($amount, $base);
    return dist_money($amount);
}

// Validates posted lines against the catalogue → [lines, subtotal, items_discount] or error string.
// Prices always come from the catalogue — the app can't raise them. $keep_prices
// (item_id → price) holds the prices an order being edited was booked at, so editing
// a pending order doesn't silently reprice items already on it.
// A line may send net_price (the discounted price agreed with the shop, ≤ the list
// price): it becomes the line's price with no line discount, and the list price is
// kept in list_price.
function dist_order_lines($ctx, $raw, $keep_prices = [], $branch_id = 0) {
    global $wpdb;
    if (!is_array($raw) || !$raw) return 'Add at least one item.';
    $merged = [];
    foreach ($raw as $l) {
        $item_id = intval($l['item_id'] ?? 0);
        $qty = dist_qty($l['qty'] ?? 0);
        if (!$item_id || $qty <= 0) continue;
        if (!isset($merged[$item_id])) $merged[$item_id] = ['qty' => 0, 'dtype' => 'fixed', 'dvalue' => 0, 'net' => null];
        $merged[$item_id]['qty'] += $qty;
        if (isset($l['net_price']) && $l['net_price'] !== '' && $l['net_price'] !== null) {
            $merged[$item_id]['net'] = max(0, dist_money($l['net_price']));
        } elseif (isset($l['discount_value'])) {
            $merged[$item_id]['dtype'] = dist_adj_type($l['discount_type'] ?? 'fixed');
            $merged[$item_id]['dvalue'] = max(0, dist_money($l['discount_value']));
        }
    }
    if (!$merged) return 'Add at least one item.';

    $ids = implode(',', array_map('intval', array_keys($merged)));
    $items = $wpdb->get_results($wpdb->prepare(
        "SELECT * FROM " . dist_t('items') . " WHERE company_id = %d AND id IN ($ids)", $ctx['company_id']
    ), OBJECT_K);

    $lines = [];
    $subtotal = 0;
    $items_discount = 0;
    foreach ($merged as $item_id => $m) {
        if (!isset($items[$item_id])) return 'An item in this order no longer exists.';
        $it = $items[$item_id];
        // Lines already on the order stay even if the item was limited to other branches since
        if ($branch_id && !isset($keep_prices[$item_id]) && !dist_item_available($item_id, $branch_id)) {
            return $it->name . ' is not available in this branch.';
        }
        if ($it->status !== 'active') return $it->name . ' is no longer available.';
        $list_price = isset($keep_prices[$item_id]) ? (float) $keep_prices[$item_id] : (float) $it->sale_price;
        $price = $list_price;
        if ($m['net'] !== null) {
            if ($m['net'] > $list_price) return 'Discounted price of ' . $it->name . ' cannot be more than ' . dist_money($list_price) . '.';
            $price = $m['net'];
            $m['dtype'] = 'fixed';
            $m['dvalue'] = 0;
        }
        if ($m['dtype'] === 'percent' && $m['dvalue'] > 100) return 'Discount on ' . $it->name . ' cannot be more than 100%.';
        $gross = dist_money($price * $m['qty']);
        $disc = dist_adj_amount($gross, $m['dtype'], $m['dvalue'], true);
        $line_total = dist_money($gross - $disc);
        $subtotal += $line_total;
        $items_discount += $disc;
        $lines[] = [
            'item_id' => $item_id, 'item_name' => $it->name, 'unit' => $it->unit,
            'qty' => $m['qty'], 'price' => $price, 'list_price' => $list_price, 'gross' => $gross,
            'discount_type' => $m['dtype'], 'discount_value' => $m['dvalue'], 'discount_amount' => $disc,
            'cost' => (float) $it->cost_price, 'line_total' => $line_total,
        ];
    }
    return [$lines, dist_money($subtotal), dist_money($items_discount)];
}

function dist_order_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $id = intval(dist_p($request, 'id', 0));

    $existing = null;
    if ($id) {
        $existing = dist_find_order($ctx, $id);
        if (!$existing) return dist_err('Order not found.', 404);
        if ($existing->status !== 'pending') return dist_err('Only pending orders can be edited.');
        $branch_id = (int) $existing->branch_id;
    } else {
        $branch_id = dist_branch_required($ctx, $request);
        if (!$branch_id) return dist_err('Choose a branch.');
    }

    $shop = dist_find_shop($ctx, intval(dist_p($request, 'shop_id', 0)));
    if (!$shop || (int) $shop->branch_id !== $branch_id) return dist_err('Choose a shop.');
    if ($shop->status !== 'active') return dist_err('This shop is inactive.');

    $keep_prices = [];
    if ($existing) {
        // The list price, not a discounted price the line was booked at
        foreach (dist_order_items($existing->id) as $it) $keep_prices[(int) $it->item_id] = (float) ($it->list_price > 0 ? $it->list_price : $it->price);
    }
    $res = dist_order_lines($ctx, dist_p($request, 'items', []), $keep_prices, $branch_id);
    if (is_string($res)) return dist_err($res);
    list($lines, $subtotal, $items_discount) = $res;

    // Older app builds send only `discount` (a fixed amount)
    $discount_type  = dist_adj_type(dist_p($request, 'discount_type', 'fixed'));
    $discount_value = max(0, dist_money(dist_p($request, 'discount_value', dist_p($request, 'discount', 0))));
    $tax_type       = dist_adj_type(dist_p($request, 'tax_type', 'percent'));
    $tax_value      = max(0, dist_money(dist_p($request, 'tax_value', 0)));
    $service_type   = dist_adj_type(dist_p($request, 'service_type', 'fixed'));
    $service_value  = max(0, dist_money(dist_p($request, 'service_value', 0)));
    if ($discount_type === 'percent' && $discount_value > 100) return dist_err('Order discount cannot be more than 100%.');

    $discount = dist_adj_amount($subtotal, $discount_type, $discount_value, true);
    $taxable  = dist_money($subtotal - $discount);
    $tax_amount     = dist_adj_amount($taxable, $tax_type, $tax_value);
    $service_amount = dist_adj_amount($taxable, $service_type, $service_value);
    $total = dist_money($taxable + $tax_amount + $service_amount);
    $pricing = compact(
        'subtotal', 'items_discount', 'discount_type', 'discount_value', 'discount',
        'tax_type', 'tax_value', 'tax_amount', 'service_type', 'service_value', 'service_amount', 'total'
    );
    $note = sanitize_textarea_field((string) dist_p($request, 'note', ''));
    $now = dist_now();

    // Payment the shop handed over while booking (new orders only; later ones go
    // through Collect payment with the order linked)
    $pay = dist_p($request, 'payment', null);
    $pay_amount = (!$existing && is_array($pay)) ? dist_money($pay['amount'] ?? 0) : 0;
    if ($pay_amount < 0) return dist_err('Payment amount cannot be negative.');
    $pay_method = in_array($pay['method'] ?? 'cash', ['cash', 'bank', 'cheque', 'online'], true) ? $pay['method'] ?? 'cash' : 'cash';

    // Admins may book on behalf of a supplier; suppliers always book as themselves
    $supplier_id = $ctx['user_id'];
    if (!dist_is_supplier($ctx)) {
        $s = intval(dist_p($request, 'supplier_id', 0));
        if ($s && intval(get_user_meta($s, 'dist_branch_id', true)) === $branch_id) $supplier_id = $s;
    }

    $wpdb->query('START TRANSACTION');
    if ($existing) {
        $wpdb->update(dist_t('orders'), array_merge($pricing, [
            'shop_id' => $shop->id, 'note' => $note, 'updated_at' => $now,
        ]), ['id' => $id]);
        $wpdb->delete(dist_t('order_items'), ['order_id' => $id]);
        $order_id = $id;
    } else {
        $wpdb->insert(dist_t('orders'), array_merge($pricing, [
            'company_id' => $ctx['company_id'], 'branch_id' => $branch_id, 'supplier_id' => $supplier_id,
            'shop_id' => $shop->id, 'status' => 'pending',
            'note' => $note, 'created_by' => $ctx['user_id'], 'created_at' => $now, 'updated_at' => $now,
        ]));
        $order_id = (int) $wpdb->insert_id;
        $wpdb->update(dist_t('orders'), ['order_no' => 'SO-' . dist_time('ymd') . '-' . str_pad($order_id, 5, '0', STR_PAD_LEFT)], ['id' => $order_id]);
    }
    // Never leave an order without its items: a failed line undoes the whole save
    $failed = !$order_id;
    foreach ($lines as $l) {
        if ($failed) break;
        $l['order_id'] = $order_id;
        $l['cost'] = 0; // snapshotted on confirm
        if (!$wpdb->insert(dist_t('order_items'), $l)) $failed = true;
    }
    if ($failed) {
        $db_error = $wpdb->last_error;
        $wpdb->query('ROLLBACK');
        // ROLLBACK does nothing on MyISAM tables: remove a new order by hand
        if (!$existing && $order_id) {
            $wpdb->delete(dist_t('order_items'), ['order_id' => $order_id]);
            $wpdb->delete(dist_t('orders'), ['id' => $order_id]);
        }
        error_log('dist_order_save: could not save order items: ' . $db_error);
        return dist_err('Could not save the order items. Please try again.' . ($db_error ? ' (' . $db_error . ')' : ''), 500);
    }
    if ($pay_amount > 0) {
        $wpdb->insert(dist_t('payments'), [
            'company_id'   => $ctx['company_id'],
            'branch_id'    => $branch_id,
            'shop_id'      => (int) $shop->id,
            'order_id'     => $order_id,
            'collected_by' => $supplier_id,
            'amount'       => $pay_amount,
            'method'       => $pay_method,
            'note'         => dist_text($pay['note'] ?? '', 255) ?: 'Collected when booking',
            'paid_at'      => dist_today(),
            'created_at'   => $now,
        ]);
    }
    $wpdb->query('COMMIT');

    if (!$existing) {
        $admins = dist_branch_user_ids($branch_id, 'distributor_branch_admin');
        $by = dist_user_name($supplier_id);
        $paid_note = $pay_amount > 0 ? ' • paid ' . number_format($pay_amount, 2) : '';
        dist_push($admins, 'New order from ' . $shop->name, $by . ' booked ' . count($lines) . ' item(s) • ' . number_format($total, 2) . $paid_note, [
            'screen' => 'OrderDetail', 'params' => ['id' => $order_id],
        ]);
    }

    return dist_ok(['id' => $order_id, 'message' => $existing ? 'Order updated.' : ($pay_amount > 0 ? 'Order booked and payment saved.' : 'Order booked.')]);
}

function dist_order_status($request) {
    $ctx = dist_ctx();
    return dist_change_order_status(
        $ctx, intval(dist_p($request, 'id', 0)), (string) dist_p($request, 'status', ''), dist_text(dist_p($request, 'reason', ''), 255)
    );
}

/*
  POST /orders/confirm-all (head office only)
    Confirms every pending order matching the Orders screen filters (branch_id,
    supplier_id, shop_id, from, to, search), oldest first, so earlier orders get the stock
    first. Each order is confirmed on its own with the usual stock check: one that can't be
    confirmed (e.g. not enough stock) is skipped and listed, and the rest still go through.
*/
function dist_orders_confirm_all($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $request->set_param('status', 'pending');
    $where = dist_orders_where($ctx, $request);
    $search = dist_text(dist_p($request, 'search', ''));
    if ($search) {
        $like = '%' . $wpdb->esc_like($search) . '%';
        $where[] = ['(o.order_no LIKE %s OR s.name LIKE %s)', $like, $like];
    }
    $max = 300;
    $orders = $wpdb->get_results(
        "SELECT o.id, o.order_no, s.name AS shop_name FROM " . dist_t('orders') . " o LEFT JOIN " . dist_t('shops') . " s ON s.id = o.shop_id" .
        dist_where($where) . " ORDER BY o.id ASC LIMIT " . ($max + 1)
    );
    $more = count($orders) > $max;
    $orders = array_slice($orders, 0, $max);
    if (!$orders) return dist_err('There are no pending orders to confirm.');

    @set_time_limit(300);
    $confirmed = 0;
    $failed = [];
    foreach ($orders as $o) {
        $res = dist_change_order_status($ctx, (int) $o->id, 'confirmed');
        $body = $res instanceof WP_REST_Response ? $res->get_data() : [];
        if (!empty($body['success'])) {
            $confirmed++;
        } else {
            $failed[] = ['id' => (int) $o->id, 'order_no' => $o->order_no, 'shop_name' => $o->shop_name ?: '', 'message' => $body['message'] ?? 'Could not confirm.'];
        }
    }
    $msg = $confirmed . ' order' . ($confirmed === 1 ? '' : 's') . ' confirmed.';
    if ($failed) $msg .= ' ' . count($failed) . ' could not be confirmed.';
    if ($more) $msg .= " Only the oldest $max were done: run it again for the rest.";
    return dist_ok(['message' => $msg, 'confirmed' => $confirmed, 'failed' => $failed, 'more' => $more]);
}

// Moves one order to a new status (stock, cost and credit rules, then notifications).
// Shared by POST /orders/status and the head office's "confirm all".
function dist_change_order_status($ctx, $id, $new, $reason = '') {
    global $wpdb;
    if (!in_array($new, ['confirmed', 'delivered', 'cancelled'], true)) return dist_err('Invalid status.');

    $wpdb->query('START TRANSACTION');
    $o = dist_find_order($ctx, $id, true);
    if (!$o) { $wpdb->query('ROLLBACK'); return dist_err('Order not found.', 404); }
    $old = $o->status;

    $allowed = [
        'pending'   => ['confirmed', 'cancelled'],
        'confirmed' => ['delivered', 'cancelled'],
        'delivered' => [],
        'cancelled' => [],
    ];
    if (!in_array($new, $allowed[$old] ?? [], true)) {
        $wpdb->query('ROLLBACK');
        return dist_err("A $old order cannot be marked $new.");
    }
    // Suppliers may only cancel their own pending orders
    if (dist_is_supplier($ctx) && !($old === 'pending' && $new === 'cancelled')) {
        $wpdb->query('ROLLBACK');
        return dist_err('Only your branch admin can do this.', 403);
    }

    $items = dist_order_items($o->id);
    $now = dist_now();
    $update = ['status' => $new, 'updated_at' => $now];

    if ($new === 'confirmed') {
        // Lock the stock rows, check everything first, then deduct
        $shortages = [];
        $costs = [];
        foreach ($items as $it) {
            $row = $wpdb->get_row($wpdb->prepare(
                "SELECT s.qty, i.cost_price FROM " . dist_t('items') . " i
                 LEFT JOIN " . dist_t('stock') . " s ON s.item_id = i.id AND s.branch_id = %d
                 WHERE i.id = %d FOR UPDATE", $o->branch_id, $it->item_id
            ));
            $have = $row ? (float) $row->qty : 0;
            $costs[$it->id] = $row ? (float) $row->cost_price : 0;
            if ($have + 0.0005 < (float) $it->qty) {
                $shortages[] = ['item' => $it->item_name, 'needed' => dist_qty($it->qty), 'available' => dist_qty($have)];
            }
        }
        if ($shortages) {
            $wpdb->query('ROLLBACK');
            $msg = 'Not enough stock: ' . implode(', ', array_map(function ($s) {
                return "{$s['item']} (need {$s['needed']}, have {$s['available']})";
            }, $shortages));
            return dist_err($msg, 409, ['shortages' => $shortages]);
        }
        $cost_total = 0;
        foreach ($items as $it) {
            $cost = $costs[$it->id];
            $cost_total += $cost * (float) $it->qty;
            $wpdb->update(dist_t('order_items'), ['cost' => $cost], ['id' => $it->id]);
            dist_stock_change($o->company_id, $o->branch_id, $it->item_id, -(float) $it->qty, 'order', $cost, $o->id, $o->order_no, $ctx['user_id']);
        }
        $update['cost_total'] = dist_money($cost_total);
        $update['confirmed_at'] = $now;
        $update['confirmed_by'] = $ctx['user_id'];
    } elseif ($new === 'delivered') {
        $update['delivered_at'] = $now;
    } elseif ($new === 'cancelled') {
        $update['cancel_reason'] = $reason;
        if ($old === 'confirmed') {
            foreach ($items as $it) {
                dist_stock_change($o->company_id, $o->branch_id, $it->item_id, (float) $it->qty, 'order_cancel', $it->cost, $o->id, $o->order_no . ' cancelled', $ctx['user_id']);
            }
        }
    }

    $wpdb->update(dist_t('orders'), $update, ['id' => $o->id]);
    $wpdb->query('COMMIT');

    if ($o->supplier_id && $o->supplier_id != $ctx['user_id']) {
        dist_push([$o->supplier_id], 'Order ' . $o->order_no . ' ' . $new, $o->shop_name . ' • ' . number_format($o->total, 2), [
            'screen' => 'OrderDetail', 'params' => ['id' => (int) $o->id],
        ]);
    }
    if (dist_is_supplier($ctx)) {
        dist_push(dist_branch_user_ids($o->branch_id, 'distributor_branch_admin'), 'Order ' . $o->order_no . ' cancelled', $o->shop_name . ' • by ' . dist_user_name($ctx['user_id']), [
            'screen' => 'OrderDetail', 'params' => ['id' => (int) $o->id],
        ]);
    }

    return dist_ok(['message' => 'Order ' . $new . '.']);
}

/* ============================================================
 * ORDER SHEET
 *   What was ordered — line by line — filtered by date (booking date), branch,
 *   supplier, shop, category, item and status. No payment information.
 *   Amounts are line totals after the item's own discount; order-level discount,
 *   tax and service charges are shown on the order (order_total), not spread on lines.
 *   Suppliers only ever see the orders they booked.
 * ============================================================ */

function dist_order_sheet_where($ctx, $request) {
    $branch_id = dist_branch_scope($ctx, $request);
    $where = dist_scope_parts($ctx, $branch_id, 'o');

    if (dist_is_supplier($ctx)) {
        $where[] = ['o.supplier_id = %d', $ctx['user_id']];
    } else {
        if ($sup = intval(dist_p($request, 'supplier_id', 0))) $where[] = ['o.supplier_id = %d', $sup];

        // Booked by: 'me' = orders this admin booked themselves (stored with their own
        // id as supplier_id); 'suppliers' = orders booked by the company's supplier logins
        $booked_by = (string) dist_p($request, 'booked_by', '');
        if ($booked_by === 'me') {
            $where[] = ['o.supplier_id = %d', $ctx['user_id']];
        } elseif ($booked_by === 'suppliers') {
            $ids = get_users([
                'role' => 'distributor_supplier', 'fields' => 'ID',
                'meta_query' => [['key' => 'dist_company_id', 'value' => $ctx['company_id']]],
            ]);
            $where[] = [$ids ? 'o.supplier_id IN (' . implode(',', array_map('intval', $ids)) . ')' : '1 = 0'];
        }
    }

    // Default: every order that's going ahead (cancelled ones left out)
    $status = (string) dist_p($request, 'status', '');
    if (in_array($status, dist_order_statuses(), true)) {
        $where[] = ['o.status = %s', $status];
    } elseif ($status !== 'all') {
        $where[] = ["o.status <> 'cancelled'"];
    }

    if ($shop = intval(dist_p($request, 'shop_id', 0)))     $where[] = ['o.shop_id = %d', $shop];
    if ($cat  = intval(dist_p($request, 'category_id', 0))) $where[] = ['i.category_id = %d', $cat];
    if ($item = intval(dist_p($request, 'item_id', 0)))     $where[] = ['oi.item_id = %d', $item];

    return array_merge($where, dist_date_parts($request, 'o.created_at'));
}

function dist_order_sheet_from() {
    return " FROM " . dist_t('order_items') . " oi
             JOIN " . dist_t('orders') . " o ON o.id = oi.order_id
             LEFT JOIN " . dist_t('items') . " i ON i.id = oi.item_id
             LEFT JOIN " . dist_t('categories') . " c ON c.id = i.category_id
             LEFT JOIN " . dist_t('shops') . " s ON s.id = o.shop_id
             LEFT JOIN " . dist_t('branches') . " b ON b.id = o.branch_id";
}

function dist_order_sheet($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_where(dist_order_sheet_where($ctx, $request));
    $from = dist_order_sheet_from();
    $group = (string) dist_p($request, 'group', 'orders');

    $summary = $wpdb->get_row(
        "SELECT COUNT(DISTINCT o.id) AS orders, COUNT(*) AS lines_count, COUNT(DISTINCT o.shop_id) AS shops,
                COALESCE(SUM(oi.qty),0) AS qty, COALESCE(SUM(oi.discount_amount),0) AS discount,
                COALESCE(SUM(oi.line_total),0) AS amount" . $from . $where
    );
    $out = [
        'group'   => $group,
        'summary' => [
            'orders'   => (int) $summary->orders,
            'lines'    => (int) $summary->lines_count,
            'shops'    => (int) $summary->shops,
            'qty'      => dist_qty($summary->qty),
            'discount' => dist_money($summary->discount),
            'amount'   => dist_money($summary->amount),
        ],
    ];

    $groups = [
        // key, label, extra (sub-label), order
        'shop'     => ['o.shop_id', 'MAX(s.name)', 'MAX(s.area)', 'amount DESC'],
        'supplier' => ['o.supplier_id', "''", "''", 'amount DESC'],
        'item'     => ['oi.item_id', 'MAX(oi.item_name)', "MAX(COALESCE(c.name, ''))", 'amount DESC'],
        'category' => ['COALESCE(i.category_id, 0)', "COALESCE(MAX(c.name), 'Uncategorised')", "''", 'amount DESC'],
        'day'      => ['DATE(o.created_at)', 'MAX(DATE(o.created_at))', "''", 'k DESC'],
        'branch'   => ['o.branch_id', 'MAX(b.name)', 'MAX(b.location)', 'amount DESC'],
    ];

    if (isset($groups[$group])) {
        list($key, $label, $extra, $order) = $groups[$group];
        $rows = $wpdb->get_results(
            "SELECT $key AS k, $label AS label, $extra AS extra, COUNT(DISTINCT o.id) AS orders, COUNT(*) AS lines_count,
                    COUNT(DISTINCT o.shop_id) AS shops, SUM(oi.qty) AS qty, MAX(oi.unit) AS unit,
                    COUNT(DISTINCT oi.unit) AS units, SUM(oi.line_total) AS amount" .
            $from . $where . " GROUP BY k ORDER BY $order LIMIT 1000"
        );
        $out['rows'] = array_map(function ($r) use ($group) {
            return [
                'key'    => $r->k,
                'label'  => $group === 'supplier' ? (dist_user_name($r->k) ?: 'Admin') : (string) $r->label,
                'sub'    => (string) $r->extra,
                'orders' => (int) $r->orders,
                'lines'  => (int) $r->lines_count,
                'shops'  => (int) $r->shops,
                // Quantities only add up when every line uses the same unit
                'qty'    => (int) $r->units === 1 ? dist_qty($r->qty) : null,
                'unit'   => (int) $r->units === 1 ? $r->unit : '',
                'amount' => dist_money($r->amount),
            ];
        }, $rows);
        return dist_ok($out);
    }

    // group = orders: a page of orders, each with its matching lines.
    // all=1 (printing / sharing the sheet) returns up to 1000 orders in one go.
    $all = (bool) dist_p($request, 'all', false);
    $page = $all ? 1 : dist_page($request);
    $per_page = $all ? 1000 : DIST_PER_PAGE;
    $offset = ($page - 1) * $per_page;
    $ids = $wpdb->get_col(
        "SELECT o.id" . $from . $where . " GROUP BY o.id ORDER BY o.id DESC LIMIT " . $per_page . " OFFSET $offset"
    );
    $orders = [];
    if ($ids) {
        $id_list = implode(',', array_map('intval', $ids));
        $lines = $wpdb->get_results(
            "SELECT oi.*, o.order_no, o.status, o.created_at, o.total AS order_total, o.shop_id, o.supplier_id, o.branch_id,
                    s.name AS shop_name, s.area AS shop_area, c.name AS category_name, b.name AS branch_name" .
            $from . $where . " AND o.id IN ($id_list) ORDER BY o.id DESC, oi.id ASC"
        );
        foreach ($lines as $l) {
            $oid = (int) $l->order_id;
            if (!isset($orders[$oid])) {
                $orders[$oid] = [
                    'id' => $oid, 'order_no' => $l->order_no, 'status' => $l->status, 'created_at' => $l->created_at,
                    'shop_id' => (int) $l->shop_id, 'shop_name' => $l->shop_name ?: '', 'shop_area' => $l->shop_area ?: '',
                    'supplier_name' => dist_user_name($l->supplier_id), 'branch_name' => $l->branch_name ?: '',
                    'order_total' => dist_money($l->order_total), 'amount' => 0, 'lines' => [],
                ];
            }
            $orders[$oid]['amount'] += (float) $l->line_total;
            $orders[$oid]['lines'][] = [
                'item_id' => (int) $l->item_id, 'name' => $l->item_name, 'category_name' => $l->category_name ?: '',
                'unit' => $l->unit, 'qty' => dist_qty($l->qty), 'price' => dist_money($l->price),
                'discount_amount' => dist_money($l->discount_amount), 'line_total' => dist_money($l->line_total),
            ];
        }
        foreach ($orders as &$o) $o['amount'] = dist_money($o['amount']);
        unset($o);
    }
    $out['orders'] = array_values($orders);
    $out['page'] = $page;
    $out['has_more'] = count($ids) === $per_page;
    return dist_ok($out);
}

/* ============================================================
 * PAYMENTS / COLLECTIONS
 * ============================================================ */

function dist_payments_where($ctx, $request) {
    $branch_id = dist_branch_scope($ctx, $request);
    $where = dist_scope_parts($ctx, $branch_id, 'p');
    if (dist_is_supplier($ctx)) {
        $where[] = ['p.collected_by = %d', $ctx['user_id']];
    } else {
        $by = intval(dist_p($request, 'collected_by', 0));
        if ($by) $where[] = ['p.collected_by = %d', $by];
    }
    $shop = intval(dist_p($request, 'shop_id', 0));
    if ($shop) $where[] = ['p.shop_id = %d', $shop];
    $from = dist_date_param(dist_p($request, 'from'));
    $to   = dist_date_param(dist_p($request, 'to'));
    if ($from) $where[] = ['p.paid_at >= %s', $from];
    if ($to)   $where[] = ['p.paid_at <= %s', $to];
    return $where;
}

function dist_payments_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_payments_where($ctx, $request);
    $page = dist_page($request);
    $offset = ($page - 1) * DIST_PER_PAGE;
    $from = " FROM " . dist_t('payments') . " p LEFT JOIN " . dist_t('shops') . " s ON s.id = p.shop_id" . dist_where($where);
    $rows = $wpdb->get_results("SELECT p.*, s.name AS shop_name" . $from . " ORDER BY p.paid_at DESC, p.id DESC LIMIT " . DIST_PER_PAGE . " OFFSET $offset");
    $total = $wpdb->get_var("SELECT COALESCE(SUM(p.amount),0)" . $from);
    $names = dist_branch_names($ctx['company_id']);
    return dist_ok([
        'payments' => array_map(function ($p) use ($names) {
            return [
                'id' => (int) $p->id, 'shop_id' => (int) $p->shop_id, 'shop_name' => $p->shop_name ?: '',
                'branch_name' => $names[(int) $p->branch_id] ?? '', 'order_id' => (int) $p->order_id,
                'amount' => dist_money($p->amount), 'method' => $p->method, 'note' => $p->note,
                'collected_by' => (int) $p->collected_by, 'collector_name' => dist_user_name($p->collected_by),
                'paid_at' => $p->paid_at, 'created_at' => $p->created_at,
            ];
        }, $rows),
        'total'    => dist_money($total),
        'page'     => $page,
        'has_more' => count($rows) === DIST_PER_PAGE,
    ]);
}

function dist_payments_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $shop = dist_find_shop($ctx, intval(dist_p($request, 'shop_id', 0)));
    if (!$shop) return dist_err('Choose a shop.');
    $amount = dist_money(dist_p($request, 'amount', 0));
    if ($amount <= 0) return dist_err('Enter the amount.');
    $method = in_array(dist_p($request, 'method', 'cash'), ['cash', 'bank', 'cheque', 'online'], true) ? dist_p($request, 'method', 'cash') : 'cash';
    $paid_at = dist_date_param(dist_p($request, 'paid_at', '')) ?: dist_today();
    if ($paid_at > dist_today()) return dist_err('Payment date cannot be in the future.');

    $order_id = intval(dist_p($request, 'order_id', 0));
    if ($order_id) {
        $o = dist_find_order(array_merge($ctx, ['role' => 'distributor_branch_admin', 'branch_id' => (int) $shop->branch_id]), $order_id);
        if (!$o || (int) $o->shop_id !== (int) $shop->id) $order_id = 0;
    }

    $wpdb->insert(dist_t('payments'), [
        'company_id'   => $ctx['company_id'],
        'branch_id'    => (int) $shop->branch_id,
        'shop_id'      => (int) $shop->id,
        'order_id'     => $order_id,
        'collected_by' => $ctx['user_id'],
        'amount'       => $amount,
        'method'       => $method,
        'note'         => dist_text(dist_p($request, 'note', ''), 255),
        'paid_at'      => $paid_at,
        'created_at'   => dist_now(),
    ]);
    $pid = (int) $wpdb->insert_id;

    if (dist_is_supplier($ctx)) {
        dist_push(dist_branch_user_ids($shop->branch_id, 'distributor_branch_admin'),
            'Payment collected: ' . number_format($amount, 2),
            $shop->name . ' • by ' . dist_user_name($ctx['user_id']),
            ['screen' => 'ShopLedger', 'params' => ['id' => (int) $shop->id]]);
    }
    return dist_ok(['id' => $pid, 'message' => 'Payment saved.']);
}

function dist_payments_delete($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id']);
    $where[] = ['id = %d', intval(dist_p($request, 'id', 0))];
    $id = $wpdb->get_var("SELECT id FROM " . dist_t('payments') . dist_where($where));
    if (!$id) return dist_err('Payment not found.', 404);
    $wpdb->delete(dist_t('payments'), ['id' => $id]);
    return dist_ok(['message' => 'Payment deleted.']);
}

/* ============================================================
 * EXPENSES
 * ============================================================ */

function dist_expenses_where($ctx, $request) {
    $branch_id = dist_branch_scope($ctx, $request);
    $where = dist_scope_parts($ctx, $branch_id, 'e');
    if (dist_is_supplier($ctx)) $where[] = ['e.user_id = %d', $ctx['user_id']];
    $from = dist_date_param(dist_p($request, 'from'));
    $to   = dist_date_param(dist_p($request, 'to'));
    if ($from) $where[] = ['e.expense_date >= %s', $from];
    if ($to)   $where[] = ['e.expense_date <= %s', $to];
    $cat = dist_text(dist_p($request, 'category', ''), 100);
    if ($cat) $where[] = ['e.category = %s', $cat];
    return $where;
}

function dist_expenses_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_expenses_where($ctx, $request);
    $page = dist_page($request);
    $offset = ($page - 1) * DIST_PER_PAGE;
    $from = " FROM " . dist_t('expenses') . " e" . dist_where($where);
    $rows = $wpdb->get_results("SELECT e.*" . $from . " ORDER BY e.expense_date DESC, e.id DESC LIMIT " . DIST_PER_PAGE . " OFFSET $offset");
    $total = $wpdb->get_var("SELECT COALESCE(SUM(e.amount),0)" . $from);
    $cats = $wpdb->get_col($wpdb->prepare(
        // Most recently used first, so repeat expenses (a loader, a driver…) are at the top
        "SELECT category FROM " . dist_t('expenses') . " WHERE company_id = %d AND category <> '' GROUP BY category ORDER BY MAX(id) DESC LIMIT 300", $ctx['company_id']
    ));
    $names = dist_branch_names($ctx['company_id']);
    return dist_ok([
        'expenses' => array_map(function ($e) use ($names) {
            return [
                'id' => (int) $e->id, 'category' => $e->category, 'amount' => dist_money($e->amount), 'note' => $e->note,
                'expense_date' => $e->expense_date, 'branch_name' => $names[(int) $e->branch_id] ?? '',
                'user_id' => (int) $e->user_id, 'user_name' => dist_user_name($e->user_id),
            ];
        }, $rows),
        'categories' => $cats,
        'total'      => dist_money($total),
        'page'       => $page,
        'has_more'   => count($rows) === DIST_PER_PAGE,
    ]);
}

function dist_find_expense($ctx, $id) {
    global $wpdb;
    $where = dist_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id']);
    $where[] = ['id = %d', $id];
    if (dist_is_supplier($ctx)) $where[] = ['user_id = %d', $ctx['user_id']];
    return $wpdb->get_row("SELECT * FROM " . dist_t('expenses') . dist_where($where));
}

function dist_expenses_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $id = intval(dist_p($request, 'id', 0));
    $data = [
        'category'     => dist_text(dist_p($request, 'category', ''), 100) ?: 'General',
        'amount'       => dist_money(dist_p($request, 'amount', 0)),
        'note'         => dist_text(dist_p($request, 'note', ''), 255),
        'expense_date' => dist_date_param(dist_p($request, 'expense_date', '')) ?: dist_today(),
    ];
    if ($data['amount'] <= 0) return dist_err('Enter the amount.');

    // Once added, only head office may change an expense
    if ($id) {
        if (!dist_is_super($ctx)) return dist_err('Only head office can edit an expense once it is added.', 403);
        if (!dist_find_expense($ctx, $id)) return dist_err('Expense not found.', 404);
        $wpdb->update(dist_t('expenses'), $data, ['id' => $id]);
        return dist_ok(['id' => $id, 'message' => 'Expense updated.']);
    }

    $branch_id = dist_branch_required($ctx, $request);
    if (!$branch_id) return dist_err('Choose a branch.');
    $data += ['company_id' => $ctx['company_id'], 'branch_id' => $branch_id, 'user_id' => $ctx['user_id'], 'created_at' => dist_now()];
    $wpdb->insert(dist_t('expenses'), $data);
    return dist_ok(['id' => (int) $wpdb->insert_id, 'message' => 'Expense added.']);
}

// Only head office may delete an expense
function dist_expenses_delete($request) {
    global $wpdb;
    $ctx = dist_ctx();
    if (!dist_is_super($ctx)) return dist_err('Only head office can delete an expense.', 403);
    $e = dist_find_expense($ctx, intval(dist_p($request, 'id', 0)));
    if (!$e) return dist_err('Expense not found.', 404);
    $wpdb->delete(dist_t('expenses'), ['id' => $e->id]);
    return dist_ok(['message' => 'Expense deleted.']);
}

/* ============================================================
 * VENDORS & PURCHASES
 *   Vendors (the companies we buy from) are shared by the whole company. A purchase
 *   is one vendor invoice received into one branch: it adds stock and what we owe.
 *   Invoice: gross = Σ qty × distributor rate; sales tax = gross × ST%; W.H tax =
 *   gross × WHT%; then compensation (Rs, or % of gross) and the freight we paid are
 *   deducted. Total = gross + sales tax + W.H tax − compensation − freight (what we
 *   owe for it).
 *   Mirrored in services/pricing.js purchaseTotals() for the live preview.
 *   Vendor payments reduce what we owe; one made while recording a purchase carries
 *   its purchase_id. Vendor balance (payable) = opening balance (per branch, carried over
 *   from the old software; head office sets it) + purchase totals − payments − damaged
 *   items deducted (damage out). Damage out paid in cash shows on the sheet but doesn't
 *   change the balance.
 *   Branch admins see their own branch's purchases, payments and balance; head office
 *   sees all branches (or one). Nobody edits a saved purchase or payment; head office
 *   may delete one (a purchase's stock is taken back out).
 * ============================================================ */

function dist_vendor_methods() { return ['cash', 'bank', 'cheque', 'online']; }

/*
 * Payment receipt photo / screenshot (optional). $data: base64 image, with or without a
 * data: prefix. Saved as a media attachment under a random file name; returns its id.
 */
function dist_save_receipt($company_id, $data) {
    if (preg_match('#^data:image/[a-z0-9.+-]+;base64,#i', $data, $m)) $data = substr($data, strlen($m[0]));
    $bin = base64_decode(preg_replace('/\s+/', '', $data), true);
    if ($bin === false || strlen($bin) < 64) return new WP_Error('dist_receipt', 'The receipt image could not be read.');
    if (strlen($bin) > 5 * 1024 * 1024) return new WP_Error('dist_receipt', 'The receipt image must be smaller than 5 MB.');
    $info = @getimagesizefromstring($bin);
    $types = ['image/png' => 'png', 'image/jpeg' => 'jpg', 'image/webp' => 'webp'];
    if (!$info || !isset($types[$info['mime']])) return new WP_Error('dist_receipt', 'The receipt must be a JPG or PNG image.');

    $name = 'dist-receipt-' . $company_id . '-' . wp_generate_password(20, false) . '.' . $types[$info['mime']];
    $upload = wp_upload_bits($name, null, $bin);
    if (!empty($upload['error'])) return new WP_Error('dist_receipt', 'Could not save the receipt: ' . $upload['error']);
    $id = wp_insert_attachment([
        'post_mime_type' => $info['mime'],
        'post_title'     => 'Vendor payment receipt',
        'post_content'   => '',
        'post_status'    => 'inherit',
    ], $upload['file']);
    if (!$id || is_wp_error($id)) {
        wp_delete_file($upload['file']);
        return new WP_Error('dist_receipt', 'Could not save the receipt.');
    }
    return (int) $id;
}

function dist_receipt_url($id) {
    return $id ? (wp_get_attachment_url((int) $id) ?: '') : '';
}

function dist_delete_receipt($id) {
    if ($id && get_post_type((int) $id) === 'attachment') wp_delete_attachment((int) $id, true);
}

function dist_purchase_totals($gross, $comp_type, $comp_value, $st_percent, $wht_percent, $freight) {
    $gross = dist_money($gross);
    $st    = dist_money($gross * $st_percent / 100);
    $wht   = dist_money($gross * $wht_percent / 100);
    $after_tax = dist_money($gross + $st + $wht);
    // % compensation is of the items total; a fixed one can't exceed the amount after tax
    $comp  = $comp_type === 'percent'
        ? dist_adj_amount($gross, 'percent', $comp_value, true)
        : dist_money(min(max(0, (float) $comp_value), $after_tax));
    $before_freight = dist_money($after_tax - $comp);
    $freight = dist_money($freight);
    return [
        'gross' => $gross, 'st_amount' => $st, 'wht_amount' => $wht, 'after_tax' => $after_tax,
        'comp_amount' => $comp, 'before_freight' => $before_freight,
        'freight' => $freight, 'total' => dist_money($before_freight - $freight),
    ];
}

// The invoice breakdown returned with a purchase
function dist_purchase_amounts($p) {
    return [
        'gross'       => dist_money($p->gross),
        'comp_type'   => $p->comp_type,
        'comp_value'  => dist_money($p->comp_value),
        'comp_amount' => dist_money($p->comp_amount),
        'after_tax'   => dist_money($p->gross + $p->st_amount + $p->wht_amount),
        'st_percent'  => (float) $p->st_percent,
        'st_amount'   => dist_money($p->st_amount),
        'wht_percent' => (float) $p->wht_percent,
        'wht_amount'  => dist_money($p->wht_amount),
        'freight'     => dist_money($p->freight),
        'total'       => dist_money($p->total),
    ];
}

function dist_find_vendor($ctx, $id) {
    global $wpdb;
    return $wpdb->get_row($wpdb->prepare(
        "SELECT * FROM " . dist_t('vendors') . " WHERE id = %d AND company_id = %d", $id, $ctx['company_id']
    ));
}

// opening / purchased / paid / last_payment columns for vendors aliased v, in one branch or
// all. "purchased" includes the opening balance, so purchased − paid is what we owe.
function dist_vendor_balance_sql($branch_id) {
    global $wpdb;
    $pb = $branch_id ? $wpdb->prepare(' AND p.branch_id = %d', $branch_id) : '';
    $vb = $branch_id ? $wpdb->prepare(' AND vp.branch_id = %d', $branch_id) : '';
    $ob = $branch_id ? $wpdb->prepare(' AND vo.branch_id = %d', $branch_id) : '';
    $cb = $branch_id ? $wpdb->prepare(' AND dc.branch_id = %d', $branch_id) : '';
    $open = "(SELECT COALESCE(SUM(vo.amount),0) FROM " . dist_t('vendor_openings') . " vo WHERE vo.vendor_id = v.id$ob)";
    return "$open AS opening,
            ($open + (SELECT COALESCE(SUM(p.total),0) FROM " . dist_t('purchases') . " p WHERE p.vendor_id = v.id$pb)) AS purchased,
            ((SELECT COALESCE(SUM(vp.amount),0) FROM " . dist_t('vendor_payments') . " vp WHERE vp.vendor_id = v.id$vb)
             + (SELECT COALESCE(SUM(dc.amount),0) FROM " . dist_t('damage_claims') . " dc WHERE dc.vendor_id = v.id AND dc.settle = 'deduct'$cb)) AS paid,
            (SELECT MAX(vp.paid_at) FROM " . dist_t('vendor_payments') . " vp WHERE vp.vendor_id = v.id$vb) AS last_payment";
}

function dist_vendor_row($v) {
    $purchased = (float) ($v->purchased ?? 0);
    $paid = (float) ($v->paid ?? 0);
    return [
        'id'           => (int) $v->id,
        'name'         => $v->name,
        'email'        => $v->email,
        'phone'        => $v->phone,
        'address'      => $v->address,
        'category'     => $v->category,
        'status'       => $v->status,
        'opening_balance' => dist_money($v->opening ?? 0),
        'purchased'    => dist_money($purchased), // includes the opening balance
        'purchases_total' => dist_money($purchased - (float) ($v->opening ?? 0)),
        'paid'         => dist_money($paid),
        'balance'      => dist_money($purchased - $paid), // > 0: we owe them
        'last_payment' => $v->last_payment ?? null,
    ];
}

function dist_vendors_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_scope($ctx, $request);
    $where = [['v.company_id = %d', $ctx['company_id']]];
    $search = dist_text(dist_p($request, 'search', ''));
    if ($search) {
        $like = '%' . $wpdb->esc_like($search) . '%';
        $where[] = ['(v.name LIKE %s OR v.phone LIKE %s OR v.email LIKE %s OR v.category LIKE %s)', $like, $like, $like, $like];
    }
    if (dist_p($request, 'active')) $where[] = ['v.status = %s', 'active'];

    $rows = $wpdb->get_results(
        "SELECT v.*, " . dist_vendor_balance_sql($branch_id) . " FROM " . dist_t('vendors') . " v" .
        dist_where($where) . " ORDER BY v.name ASC LIMIT 1000"
    );
    $cats = $wpdb->get_col($wpdb->prepare(
        "SELECT category FROM " . dist_t('vendors') . " WHERE company_id = %d AND category <> '' GROUP BY category ORDER BY category LIMIT 300",
        $ctx['company_id']
    ));
    return dist_ok([
        'vendors'    => array_map('dist_vendor_row', $rows),
        'categories' => $cats,
    ]);
}

function dist_vendors_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $id = intval(dist_p($request, 'id', 0));
    $email = sanitize_email((string) dist_p($request, 'email', ''));
    if (trim((string) dist_p($request, 'email', '')) !== '' && !is_email($email)) return dist_err('Enter a valid email, or leave it empty.');
    $data = [
        'name'     => dist_text(dist_p($request, 'name', '')),
        'email'    => $email,
        'phone'    => dist_text(dist_p($request, 'phone', ''), 50),
        'address'  => dist_text(dist_p($request, 'address', ''), 255),
        'category' => dist_text(dist_p($request, 'category', '')),
    ];
    if (!$data['name']) return dist_err('Enter the vendor name.');

    $dup = $wpdb->get_var($wpdb->prepare(
        "SELECT id FROM " . dist_t('vendors') . " WHERE company_id = %d AND LOWER(name) = LOWER(%s) AND id <> %d",
        $ctx['company_id'], $data['name'], $id
    ));
    if ($dup) return dist_err('A vendor with this name already exists.');

    if ($id) {
        if (!dist_find_vendor($ctx, $id)) return dist_err('Vendor not found.', 404);
        $data['status'] = dist_p($request, 'status', '') === 'inactive' ? 'inactive' : 'active';
        $wpdb->update(dist_t('vendors'), $data, ['id' => $id]);
        return dist_ok(['id' => $id, 'message' => 'Vendor updated.']);
    }
    // Head office bringing a vendor from the old software can set one branch's balance too
    $opening = dist_is_super($ctx) && is_numeric(dist_p($request, 'opening_balance', '')) ? dist_money(dist_p($request, 'opening_balance')) : 0;
    $opening_branch = intval(dist_p($request, 'opening_branch_id', 0));
    if (abs($opening) >= 0.01 && !dist_branch_belongs($opening_branch, $ctx['company_id'])) {
        return dist_err('Choose the branch for the opening balance.');
    }
    $wpdb->insert(dist_t('vendors'), $data + [
        'company_id' => $ctx['company_id'], 'status' => 'active', 'created_by' => $ctx['user_id'], 'created_at' => dist_now(),
    ]);
    $vendor_id = (int) $wpdb->insert_id;
    if (abs($opening) >= 0.01) {
        dist_set_vendor_opening($ctx, $vendor_id, $opening_branch, $opening,
            dist_date_param(dist_p($request, 'opening_date', '')) ?: dist_today(), dist_text(dist_p($request, 'opening_note', ''), 255));
    }
    return dist_ok(['id' => $vendor_id, 'message' => 'Vendor added.']);
}

// One branch's opening balance with a vendor; 0 removes it
function dist_set_vendor_opening($ctx, $vendor_id, $branch_id, $amount, $as_of, $note) {
    global $wpdb;
    $t = dist_t('vendor_openings');
    if (abs($amount) < 0.01) {
        $wpdb->delete($t, ['vendor_id' => $vendor_id, 'branch_id' => $branch_id]);
        return;
    }
    $wpdb->query($wpdb->prepare(
        "INSERT INTO $t (company_id, vendor_id, branch_id, amount, as_of, note, set_by, set_at) VALUES (%d, %d, %d, %f, %s, %s, %d, %s)
         ON DUPLICATE KEY UPDATE amount = VALUES(amount), as_of = VALUES(as_of), note = VALUES(note), set_by = VALUES(set_by), set_at = VALUES(set_at)",
        $ctx['company_id'], $vendor_id, $branch_id, $amount, $as_of, $note, $ctx['user_id'], dist_now()
    ));
}

/*
  POST /vendors/opening-balance (head office only)
    vendor_id, branch_id, amount (what that branch owed the vendor in the old software;
    negative = advance paid), date (as of, default today), note. 0 removes it.
*/
function dist_vendor_opening_balance($request) {
    $ctx = dist_ctx();
    $vendor = dist_find_vendor($ctx, intval(dist_p($request, 'vendor_id', 0)));
    if (!$vendor) return dist_err('Vendor not found.', 404);
    $branch_id = intval(dist_p($request, 'branch_id', 0));
    if (!$branch_id || !dist_branch_belongs($branch_id, $ctx['company_id'])) return dist_err('Choose the branch.');
    $raw = trim((string) dist_p($request, 'amount', ''));
    if ($raw === '' || !is_numeric($raw)) return dist_err('Enter the opening balance (0 to remove it).');
    $amount = dist_money($raw);
    dist_set_vendor_opening($ctx, (int) $vendor->id, $branch_id, $amount,
        dist_date_param(dist_p($request, 'date', '')) ?: dist_today(), dist_text(dist_p($request, 'note', ''), 255));
    return dist_ok(['message' => abs($amount) >= 0.01 ? 'Opening balance saved.' : 'Opening balance removed.']);
}

// Purchases (+ what we owe) and payments (− what we owe), oldest to newest with a running balance
function dist_vendor_ledger($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $vendor = dist_find_vendor($ctx, intval(dist_p($request, 'vendor_id', 0)));
    if (!$vendor) return dist_err('Vendor not found.', 404);
    $branch_id = dist_branch_scope($ctx, $request);

    $pw = dist_scope_parts($ctx, $branch_id, 'p');
    $pw[] = ['p.vendor_id = %d', $vendor->id];
    $purchases = $wpdb->get_results(
        "SELECT p.id, p.invoice_no, p.invoice_date, p.total, p.freight, p.branch_id, p.created_by, p.created_at FROM " . dist_t('purchases') . " p" . dist_where($pw)
    );
    $vw = dist_scope_parts($ctx, $branch_id, 'vp');
    $vw[] = ['vp.vendor_id = %d', $vendor->id];
    $payments = $wpdb->get_results(
        "SELECT vp.* FROM " . dist_t('vendor_payments') . " vp" . dist_where($vw)
    );
    $names = dist_branch_names($ctx['company_id']);

    $entries = [];
    // Item lines of every invoice (one query), for quantities on the statement
    $lines = [];
    if ($purchases) {
        $pids = implode(',', array_map(function ($p) { return (int) $p->id; }, $purchases));
        foreach ($wpdb->get_results("SELECT purchase_id, item_name, unit, qty, rate FROM " . dist_t('purchase_items') . " WHERE purchase_id IN ($pids) ORDER BY id ASC") as $l) {
            $lines[(int) $l->purchase_id][] = ['name' => $l->item_name, 'unit' => $l->unit, 'qty' => dist_qty($l->qty), 'rate' => dist_money($l->rate)];
        }
    }
    foreach ($purchases as $p) {
        $entries[] = [
            'type' => 'purchase', 'id' => (int) $p->id, 'ref' => $p->invoice_no, 'debit' => dist_money($p->total), 'credit' => 0,
            'date' => $p->invoice_date . ' ' . substr($p->created_at, 11), 'by' => dist_user_name($p->created_by),
            'branch_name' => $names[(int) $p->branch_id] ?? '', 'note' => '', 'freight' => dist_money($p->freight),
            'lines' => $lines[(int) $p->id] ?? [],
        ];
    }
    foreach ($payments as $vp) {
        $entries[] = [
            'type' => 'payment', 'id' => (int) $vp->id, 'ref' => ucfirst($vp->method), 'debit' => 0, 'credit' => dist_money($vp->amount),
            'date' => $vp->paid_at . ' ' . substr($vp->created_at, 11), 'by' => dist_user_name($vp->created_by),
            'branch_name' => $names[(int) $vp->branch_id] ?? '', 'note' => $vp->note, 'purchase_id' => (int) $vp->purchase_id,
            'method' => $vp->method, 'amount' => dist_money($vp->amount), 'paid_at' => $vp->paid_at,
            'receipt_url' => dist_receipt_url($vp->receipt_id),
        ];
    }
    // Damaged out to this vendor: deducted ones lower the balance; cash ones are shown only
    $cw = dist_scope_parts($ctx, $branch_id, 'dc');
    $cw[] = ['dc.vendor_id = %d', $vendor->id];
    $claims = $wpdb->get_results("SELECT dc.* FROM " . dist_t('damage_claims') . " dc" . dist_where($cw));
    $claim_lines = [];
    if ($claims) {
        $cids = implode(',', array_map(function ($c) { return (int) $c->id; }, $claims));
        foreach ($wpdb->get_results(
            "SELECT d.claim_id, d.qty, d.unit_cost, i.name, i.unit FROM " . dist_t('damages') . " d JOIN " . dist_t('items') . " i ON i.id = d.item_id WHERE d.claim_id IN ($cids) ORDER BY d.id"
        ) as $l) {
            $claim_lines[(int) $l->claim_id][] = ['name' => $l->name, 'unit' => $l->unit, 'qty' => dist_qty($l->qty), 'rate' => dist_money($l->unit_cost)];
        }
    }
    foreach ($claims as $c) {
        $deduct = $c->settle === 'deduct';
        $entries[] = [
            'type' => 'damage', 'id' => (int) $c->id, 'ref' => $deduct ? 'Deducted' : 'Cash received',
            'debit' => 0, 'credit' => $deduct ? dist_money($c->amount) : 0, 'amount' => dist_money($c->amount),
            'settle' => $c->settle, 'cost_value' => dist_money($c->cost_value),
            'date' => $c->claim_date . ' ' . substr($c->created_at, 11), 'by' => dist_user_name($c->created_by),
            'branch_name' => $names[(int) $c->branch_id] ?? '', 'note' => $c->note, 'lines' => $claim_lines[(int) $c->id] ?? [],
        ];
    }

    usort($entries, function ($a, $b) { return strcmp($a['date'], $b['date']) ?: ($a['type'] === 'purchase' ? -1 : 1); });

    // Opening balances from the old software come first (one per branch). Head office gets
    // every branch's, so the app can show / edit them whatever branch is filtered.
    $ow = dist_scope_parts($ctx, 0, 'vo');
    $ow[] = ['vo.vendor_id = %d', $vendor->id];
    $all_openings = $wpdb->get_results("SELECT vo.* FROM " . dist_t('vendor_openings') . " vo" . dist_where($ow) . " ORDER BY vo.as_of ASC, vo.id ASC");
    $openings = [];
    $opening_entries = [];
    foreach ($all_openings as $o) {
        $row = [
            'branch_id' => (int) $o->branch_id, 'branch_name' => $names[(int) $o->branch_id] ?? '',
            'amount' => dist_money($o->amount), 'as_of' => $o->as_of, 'note' => $o->note,
        ];
        if (dist_is_super($ctx)) $openings[] = $row;
        if ($branch_id && (int) $o->branch_id !== $branch_id) continue;
        if (!dist_is_super($ctx)) $openings[] = $row;
        $amt = (float) $o->amount;
        $opening_entries[] = [
            'type' => 'opening', 'id' => (int) $o->id, 'ref' => 'Opening balance',
            'debit' => $amt > 0 ? dist_money($amt) : 0, 'credit' => $amt < 0 ? dist_money(-$amt) : 0,
            'date' => $o->as_of, 'by' => dist_user_name($o->set_by), 'branch_id' => (int) $o->branch_id,
            'branch_name' => $names[(int) $o->branch_id] ?? '', 'note' => $o->note,
        ];
    }
    $entries = array_merge($opening_entries, $entries);

    $bal = 0;
    $opening = 0;
    $purchased = 0;
    $paid = 0;
    foreach ($entries as &$e) {
        $bal += $e['debit'] - $e['credit'];
        if ($e['type'] === 'opening') $opening += $e['debit'] - $e['credit'];
        else { $purchased += $e['debit']; $paid += $e['credit']; }
        $e['balance'] = dist_money($bal);
    }
    unset($e);
    $purchased += $opening;

    // Totals over the chosen invoice dates (all dates when none): freight, taxes, compensation
    $sw = $pw;
    $sfrom = dist_date_param(dist_p($request, 'from'));
    $sto   = dist_date_param(dist_p($request, 'to'));
    if ($sfrom) $sw[] = ['p.invoice_date >= %s', $sfrom];
    if ($sto)   $sw[] = ['p.invoice_date <= %s', $sto];
    $sum = $wpdb->get_row(
        "SELECT COUNT(*) AS n, COALESCE(SUM(p.gross),0) AS gross, COALESCE(SUM(p.comp_amount),0) AS comp,
                COALESCE(SUM(p.st_amount),0) AS st, COALESCE(SUM(p.wht_amount),0) AS wht,
                COALESCE(SUM(p.freight),0) AS freight, COALESCE(SUM(p.total),0) AS total
         FROM " . dist_t('purchases') . " p" . dist_where($sw)
    );

    $vendor->opening = $opening;
    $vendor->purchased = $purchased;
    $vendor->paid = $paid;
    $vendor->last_payment = $payments ? max(array_map(function ($x) { return $x->paid_at; }, $payments)) : null;
    return dist_ok([
        'vendor'  => dist_vendor_row($vendor),
        'summary' => [
            'purchases'   => (int) $sum->n,
            'gross'       => dist_money($sum->gross),
            'comp_amount' => dist_money($sum->comp),
            'st_amount'   => dist_money($sum->st),
            'wht_amount'  => dist_money($sum->wht),
            'freight'     => dist_money($sum->freight),
            'total'       => dist_money($sum->total),
        ],
        'openings' => $openings,
        'entries' => array_reverse($entries), // newest first
    ]);
}

function dist_purchases_where($ctx, $request) {
    $where = dist_scope_parts($ctx, dist_branch_scope($ctx, $request), 'p');
    if ($vendor = intval(dist_p($request, 'vendor_id', 0))) $where[] = ['p.vendor_id = %d', $vendor];
    $from = dist_date_param(dist_p($request, 'from'));
    $to   = dist_date_param(dist_p($request, 'to'));
    if ($from) $where[] = ['p.invoice_date >= %s', $from];
    if ($to)   $where[] = ['p.invoice_date <= %s', $to];
    $search = dist_text(dist_p($request, 'search', ''), 100);
    if ($search) {
        global $wpdb;
        $where[] = ['p.invoice_no LIKE %s', '%' . $wpdb->esc_like($search) . '%'];
    }
    return $where;
}

function dist_purchases_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_where(dist_purchases_where($ctx, $request));
    $page = dist_page($request);
    $offset = ($page - 1) * DIST_PER_PAGE;
    $rows = $wpdb->get_results(
        "SELECT p.*, v.name AS vendor_name,
                (SELECT COUNT(*) FROM " . dist_t('purchase_items') . " pi WHERE pi.purchase_id = p.id) AS lines_count,
                (SELECT COALESCE(SUM(vp.amount),0) FROM " . dist_t('vendor_payments') . " vp WHERE vp.purchase_id = p.id) AS paid_now
         FROM " . dist_t('purchases') . " p
         LEFT JOIN " . dist_t('vendors') . " v ON v.id = p.vendor_id" .
        $where . " ORDER BY p.invoice_date DESC, p.id DESC LIMIT " . DIST_PER_PAGE . " OFFSET $offset"
    );
    $sums = $wpdb->get_row("SELECT COALESCE(SUM(p.total),0) AS total, COALESCE(SUM(p.freight),0) AS freight FROM " . dist_t('purchases') . " p" . $where);
    $total = $sums->total;
    $names = dist_branch_names($ctx['company_id']);
    return dist_ok([
        'freight'   => dist_money($sums->freight),
        'purchases' => array_map(function ($p) use ($names) {
            return [
                'id' => (int) $p->id, 'invoice_no' => $p->invoice_no, 'invoice_date' => $p->invoice_date,
                'vendor_id' => (int) $p->vendor_id, 'vendor_name' => $p->vendor_name ?: '',
                'branch_name' => $names[(int) $p->branch_id] ?? '', 'total' => dist_money($p->total),
                'freight' => dist_money($p->freight), 'paid_now' => dist_money($p->paid_now), 'lines' => (int) $p->lines_count,
                'by' => dist_user_name($p->created_by), 'created_at' => $p->created_at,
            ];
        }, $rows),
        'total'    => dist_money($total),
        'page'     => $page,
        'has_more' => count($rows) === DIST_PER_PAGE,
    ]);
}

function dist_find_purchase($ctx, $id) {
    global $wpdb;
    $where = dist_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id'], 'p');
    $where[] = ['p.id = %d', $id];
    return $wpdb->get_row("SELECT p.* FROM " . dist_t('purchases') . " p" . dist_where($where));
}

function dist_purchase_view($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $p = dist_find_purchase($ctx, intval(dist_p($request, 'id', 0)));
    if (!$p) return dist_err('Purchase not found.', 404);
    $vendor = dist_find_vendor($ctx, $p->vendor_id);
    $lines = $wpdb->get_results($wpdb->prepare(
        "SELECT * FROM " . dist_t('purchase_items') . " WHERE purchase_id = %d ORDER BY id ASC", $p->id
    ));
    $pays = $wpdb->get_results($wpdb->prepare(
        "SELECT * FROM " . dist_t('vendor_payments') . " WHERE purchase_id = %d ORDER BY id ASC", $p->id
    ));
    $names = dist_branch_names($ctx['company_id']);
    return dist_ok(['purchase' => dist_purchase_amounts($p) + [
        'id' => (int) $p->id, 'invoice_no' => $p->invoice_no, 'invoice_date' => $p->invoice_date,
        'vendor_id' => (int) $p->vendor_id, 'vendor_name' => $vendor ? $vendor->name : '',
        'branch_id' => (int) $p->branch_id, 'branch_name' => $names[(int) $p->branch_id] ?? '',
        'note' => $p->note,
        'by' => dist_user_name($p->created_by), 'created_at' => $p->created_at,
        'lines' => array_map(function ($l) {
            return [
                'item_id' => (int) $l->item_id, 'name' => $l->item_name, 'sku' => $l->sku, 'unit' => $l->unit,
                'qty' => dist_qty($l->qty), 'rate' => dist_money($l->rate), 'line_total' => dist_money($l->line_total),
            ];
        }, $lines),
        'payments' => array_map(function ($x) {
            return [
                'id' => (int) $x->id, 'amount' => dist_money($x->amount), 'method' => $x->method,
                'note' => $x->note, 'paid_at' => $x->paid_at, 'receipt_url' => dist_receipt_url($x->receipt_id),
            ];
        }, $pays),
    ]]);
}

/*
 * lines: [{ item_id?, name, sku, unit, rate, retail_price, qty }]
 *   item_id      → that catalogue item
 *   no item_id   → the item with this SKU if one exists, otherwise a new item
 *                  (cost price = rate, sale price = retail_price)
 * Existing items only get stock: their prices and cost are left as they are.
 */
function dist_purchase_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_required($ctx, $request);
    if (!$branch_id) return dist_err('Choose a branch.');
    $vendor = dist_find_vendor($ctx, intval(dist_p($request, 'vendor_id', 0)));
    if (!$vendor) return dist_err('Choose a vendor.');
    if ($vendor->status !== 'active') return dist_err('This vendor is inactive.');

    $invoice_no = dist_text(dist_p($request, 'invoice_no', ''), 100);
    if (!$invoice_no) return dist_err('Enter the invoice number.');
    $invoice_date = dist_date_param(dist_p($request, 'invoice_date', ''));
    if (!$invoice_date) return dist_err('Enter the invoice date.');
    if ($invoice_date > dist_today()) return dist_err('Invoice date cannot be in the future.');
    $dup = $wpdb->get_var($wpdb->prepare(
        "SELECT id FROM " . dist_t('purchases') . " WHERE company_id = %d AND vendor_id = %d AND invoice_no = %s",
        $ctx['company_id'], $vendor->id, $invoice_no
    ));
    if ($dup) return dist_err('Invoice ' . $invoice_no . ' from ' . $vendor->name . ' is already recorded.');

    // Validate every line before anything is written
    $raw = dist_p($request, 'lines', []);
    if (!is_array($raw) || !$raw) return dist_err('Add at least one item.');
    $plan = [];
    $total = 0;
    foreach (array_values($raw) as $n => $l) {
        if (!is_array($l)) return dist_err('Invalid item line.');
        $row = $n + 1;
        $qty  = dist_qty($l['qty'] ?? 0);
        $rate = dist_money($l['rate'] ?? 0);
        if ($qty <= 0) return dist_err("Line $row: enter the quantity.");
        if ($rate < 0) return dist_err("Line $row: the rate cannot be negative.");

        $item = null;
        $sku = dist_text($l['sku'] ?? '', 100);
        if (!empty($l['item_id'])) {
            $item = $wpdb->get_row($wpdb->prepare(
                "SELECT * FROM " . dist_t('items') . " WHERE id = %d AND company_id = %d", intval($l['item_id']), $ctx['company_id']
            ));
            if (!$item) return dist_err("Line $row: item not found.");
        } elseif ($sku !== '') {
            // Stock goes to the item that already has this SKU
            $item = $wpdb->get_row($wpdb->prepare(
                "SELECT * FROM " . dist_t('items') . " WHERE company_id = %d AND sku = %s", $ctx['company_id'], $sku
            ));
        }
        if ($item && !dist_item_available($item->id, $branch_id)) {
            return dist_err("Line $row: {$item->name} is not available in this branch. Ask head office to add this branch to it.");
        }
        $new = null;
        if (!$item) {
            $name = dist_text($l['name'] ?? '');
            if (!$name) return dist_err("Line $row: enter the new item's name.");
            $new = [
                'name' => $name, 'sku' => $sku, 'unit' => dist_text($l['unit'] ?? 'pcs', 30) ?: 'pcs',
                'cost_price' => $rate, 'sale_price' => max(0, dist_money($l['retail_price'] ?? 0)),
            ];
        }
        $line_total = dist_money($qty * $rate);
        $total += $line_total;
        $plan[] = ['item' => $item, 'new' => $new, 'qty' => $qty, 'rate' => $rate, 'line_total' => $line_total];
    }

    // Compensation, taxes and freight
    $comp_type = dist_p($request, 'comp_type', 'fixed') === 'percent' ? 'percent' : 'fixed';
    $comp_value = dist_money(dist_p($request, 'comp_value', 0));
    $st_percent = round((float) dist_p($request, 'st_percent', 0), 2);
    $wht_percent = round((float) dist_p($request, 'wht_percent', 0), 2);
    $freight = dist_money(dist_p($request, 'freight', 0));
    if ($comp_value < 0 || $freight < 0) return dist_err('Compensation and freight cannot be negative.');
    if ($comp_type === 'percent' && $comp_value > 100) return dist_err('Compensation cannot be more than 100%.');
    if ($st_percent < 0 || $st_percent > 100) return dist_err('Sales tax must be between 0 and 100%.');
    if ($wht_percent < 0 || $wht_percent > 100) return dist_err('W.H tax must be between 0 and 100%.');
    $t = dist_purchase_totals($total, $comp_type, $comp_value, $st_percent, $wht_percent, $freight);
    if ($comp_type === 'fixed' && $comp_value > $t['after_tax']) return dist_err('Compensation cannot be more than the amount after tax (' . number_format($t['after_tax'], 2) . ').');
    if ($t['freight'] > $t['before_freight']) return dist_err('Freight cannot be more than the invoice amount (' . number_format($t['before_freight'], 2) . ').');
    $total = $t['total'];

    $pay = dist_p($request, 'payment', null);
    $pay_amount = is_array($pay) ? dist_money($pay['amount'] ?? 0) : 0;
    if ($pay_amount < 0) return dist_err('Payment amount cannot be negative.');
    $pay_method = is_array($pay) && in_array($pay['method'] ?? 'cash', dist_vendor_methods(), true) ? ($pay['method'] ?? 'cash') : 'cash';

    // Optional receipt for the payment made with the invoice
    $receipt_id = 0;
    if ($pay_amount > 0 && is_array($pay) && !empty($pay['receipt'])) {
        $receipt_id = dist_save_receipt($ctx['company_id'], (string) $pay['receipt']);
        if (is_wp_error($receipt_id)) return dist_err($receipt_id->get_error_message());
    }

    $now = dist_now();
    $wpdb->query('START TRANSACTION');
    $wpdb->insert(dist_t('purchases'), [
        'company_id' => $ctx['company_id'], 'branch_id' => $branch_id, 'vendor_id' => (int) $vendor->id,
        'invoice_no' => $invoice_no, 'invoice_date' => $invoice_date,
        'gross' => $t['gross'], 'comp_type' => $comp_type, 'comp_value' => $comp_value, 'comp_amount' => $t['comp_amount'],
        'st_percent' => $st_percent, 'st_amount' => $t['st_amount'], 'wht_percent' => $wht_percent, 'wht_amount' => $t['wht_amount'],
        'freight' => $t['freight'], 'total' => $total,
        'note' => dist_text(dist_p($request, 'note', ''), 255), 'created_by' => $ctx['user_id'], 'created_at' => $now,
    ]);
    $purchase_id = (int) $wpdb->insert_id;
    if (!$purchase_id) {
        $wpdb->query('ROLLBACK');
        dist_delete_receipt($receipt_id);
        return dist_err('Could not save the purchase. Please try again.', 500);
    }

    $created = 0;
    $note = 'Purchase ' . $invoice_no . ' · ' . $vendor->name;
    foreach ($plan as $p) {
        $item = $p['item'];
        if (!$item && $p['new']) {
            // A second new line with the same SKU on this invoice joins the first one
            if ($p['new']['sku'] !== '') {
                $item = $wpdb->get_row($wpdb->prepare(
                    "SELECT * FROM " . dist_t('items') . " WHERE company_id = %d AND sku = %s", $ctx['company_id'], $p['new']['sku']
                ));
            }
            if (!$item) {
                $wpdb->insert(dist_t('items'), $p['new'] + [
                    'company_id' => $ctx['company_id'], 'category_id' => 0, 'low_stock' => 0, 'status' => 'active',
                    'created_at' => $now, 'updated_at' => $now,
                ]);
                $item = (object) ($p['new'] + ['id' => (int) $wpdb->insert_id]);
                // A branch admin's new item is for their branch; head office's for all branches
                if (!dist_is_super($ctx)) dist_set_item_branches((int) $item->id, [$branch_id]);
                $created++;
            }
        }
        $wpdb->insert(dist_t('purchase_items'), [
            'purchase_id' => $purchase_id, 'item_id' => (int) $item->id, 'item_name' => $item->name,
            'sku' => $item->sku, 'unit' => $item->unit, 'qty' => $p['qty'], 'rate' => $p['rate'], 'line_total' => $p['line_total'],
        ]);
        dist_stock_change($ctx['company_id'], $branch_id, (int) $item->id, $p['qty'], 'purchase', $p['rate'], $purchase_id, $note, $ctx['user_id']);
    }

    if ($pay_amount > 0) {
        $wpdb->insert(dist_t('vendor_payments'), [
            'company_id' => $ctx['company_id'], 'branch_id' => $branch_id, 'vendor_id' => (int) $vendor->id,
            'purchase_id' => $purchase_id, 'amount' => $pay_amount, 'method' => $pay_method,
            'note' => 'Paid with invoice ' . $invoice_no, 'paid_at' => $invoice_date, 'receipt_id' => $receipt_id,
            'created_by' => $ctx['user_id'], 'created_at' => $now,
        ]);
    }
    $wpdb->query('COMMIT');

    return dist_ok([
        'id' => $purchase_id, 'total' => $total,
        'message' => 'Purchase saved' . ($created ? " · $created new item" . ($created === 1 ? '' : 's') . ' added' : '') . '.',
    ]);
}

// Head office: remove a wrong purchase, its stock and the payment made with it
function dist_purchase_delete($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $p = dist_find_purchase($ctx, intval(dist_p($request, 'id', 0)));
    if (!$p) return dist_err('Purchase not found.', 404);
    $lines = $wpdb->get_results($wpdb->prepare(
        "SELECT item_id, item_name, unit, SUM(qty) AS qty FROM " . dist_t('purchase_items') . " WHERE purchase_id = %d GROUP BY item_id, item_name, unit", $p->id
    ));
    // The stock must still be there to take back out
    foreach ($lines as $l) {
        $have = (float) $wpdb->get_var($wpdb->prepare(
            "SELECT qty FROM " . dist_t('stock') . " WHERE branch_id = %d AND item_id = %d", $p->branch_id, $l->item_id
        ));
        if ($have + 1e-9 < (float) $l->qty) {
            return dist_err('Cannot delete: only ' . dist_qty($have) . ' ' . $l->unit . ' of ' . $l->item_name .
                ' left in stock (this purchase added ' . dist_qty($l->qty) . '). Adjust the stock first.');
        }
    }
    $wpdb->query('START TRANSACTION');
    foreach ($lines as $l) {
        dist_stock_change($ctx['company_id'], (int) $p->branch_id, (int) $l->item_id, -((float) $l->qty), 'purchase_void', 0, (int) $p->id,
            'Deleted purchase ' . $p->invoice_no, $ctx['user_id']);
    }
    $receipts = $wpdb->get_col($wpdb->prepare(
        "SELECT receipt_id FROM " . dist_t('vendor_payments') . " WHERE purchase_id = %d AND receipt_id > 0", $p->id
    ));
    $wpdb->delete(dist_t('purchase_items'), ['purchase_id' => $p->id]);
    $wpdb->delete(dist_t('vendor_payments'), ['purchase_id' => $p->id]);
    $wpdb->delete(dist_t('purchases'), ['id' => $p->id]);
    $wpdb->query('COMMIT');
    foreach ($receipts as $rid) dist_delete_receipt($rid);
    return dist_ok(['message' => 'Purchase deleted and its stock removed.']);
}

function dist_vendor_payment_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_required($ctx, $request);
    if (!$branch_id) return dist_err('Choose a branch.');
    $vendor = dist_find_vendor($ctx, intval(dist_p($request, 'vendor_id', 0)));
    if (!$vendor) return dist_err('Choose a vendor.');
    $amount = dist_money(dist_p($request, 'amount', 0));
    if ($amount <= 0) return dist_err('Enter the amount.');
    $method = in_array(dist_p($request, 'method', 'cash'), dist_vendor_methods(), true) ? dist_p($request, 'method', 'cash') : 'cash';
    $paid_at = dist_date_param(dist_p($request, 'paid_at', '')) ?: dist_today();
    if ($paid_at > dist_today()) return dist_err('Payment date cannot be in the future.');
    $receipt_id = 0;
    if ($receipt = (string) dist_p($request, 'receipt', '')) {
        $receipt_id = dist_save_receipt($ctx['company_id'], $receipt);
        if (is_wp_error($receipt_id)) return dist_err($receipt_id->get_error_message());
    }

    $wpdb->insert(dist_t('vendor_payments'), [
        'company_id' => $ctx['company_id'], 'branch_id' => $branch_id, 'vendor_id' => (int) $vendor->id,
        'purchase_id' => 0, 'amount' => $amount, 'method' => $method, 'receipt_id' => $receipt_id,
        'note' => dist_text(dist_p($request, 'note', ''), 255), 'paid_at' => $paid_at,
        'created_by' => $ctx['user_id'], 'created_at' => dist_now(),
    ]);
    return dist_ok(['id' => (int) $wpdb->insert_id, 'message' => 'Payment saved.']);
}

function dist_vendor_payment_delete($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $id = intval(dist_p($request, 'id', 0));
    $row = $wpdb->get_row($wpdb->prepare(
        "SELECT id, receipt_id FROM " . dist_t('vendor_payments') . " WHERE id = %d AND company_id = %d", $id, $ctx['company_id']
    ));
    if (!$row) return dist_err('Payment not found.', 404);
    $wpdb->delete(dist_t('vendor_payments'), ['id' => $id]);
    dist_delete_receipt($row->receipt_id);
    return dist_ok(['message' => 'Payment deleted.']);
}

// Add a receipt to a payment saved without one (admins, own branch). Replacing an existing
// receipt is head office only, so a branch can't swap the proof after the fact.
function dist_vendor_payment_receipt($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id']);
    $where[] = ['id = %d', intval(dist_p($request, 'id', 0))];
    $row = $wpdb->get_row("SELECT id, receipt_id FROM " . dist_t('vendor_payments') . dist_where($where));
    if (!$row) return dist_err('Payment not found.', 404);
    if ($row->receipt_id && !dist_is_super($ctx)) return dist_err('This payment already has a receipt. Only head office can replace it.', 403);
    $receipt = (string) dist_p($request, 'receipt', '');
    if ($receipt === '') return dist_err('Choose the receipt image.');
    $rid = dist_save_receipt($ctx['company_id'], $receipt);
    if (is_wp_error($rid)) return dist_err($rid->get_error_message());
    $wpdb->update(dist_t('vendor_payments'), ['receipt_id' => $rid], ['id' => $row->id]);
    dist_delete_receipt($row->receipt_id);
    return dist_ok(['receipt_url' => dist_receipt_url($rid), 'message' => 'Receipt saved.']);
}

/* ============================================================
 * ASSETS
 * ============================================================ */

function dist_assets_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_scope($ctx, $request);
    $where = dist_scope_parts($ctx, $branch_id);
    $rows = $wpdb->get_results("SELECT * FROM " . dist_t('assets') . dist_where($where) . " ORDER BY name ASC");
    $names = dist_branch_names($ctx['company_id']);
    $total = 0;
    $out = array_map(function ($a) use ($names, &$total) {
        if ($a->status === 'active') $total += (float) $a->value;
        return [
            'id' => (int) $a->id, 'name' => $a->name, 'category' => $a->category, 'quantity' => dist_qty($a->quantity),
            'value' => dist_money($a->value), 'purchase_date' => $a->purchase_date, 'assigned_to' => $a->assigned_to,
            'note' => $a->note, 'status' => $a->status, 'branch_id' => (int) $a->branch_id,
            'branch_name' => $names[(int) $a->branch_id] ?? '',
        ];
    }, $rows);
    return dist_ok(['assets' => $out, 'total_value' => dist_money($total)]);
}

function dist_assets_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $id = intval(dist_p($request, 'id', 0));
    $data = [
        'name'          => dist_text(dist_p($request, 'name', '')),
        'category'      => dist_text(dist_p($request, 'category', ''), 100),
        'quantity'      => max(0, dist_qty(dist_p($request, 'quantity', 1))),
        'value'         => max(0, dist_money(dist_p($request, 'value', 0))),
        'purchase_date' => dist_date_param(dist_p($request, 'purchase_date', '')) ?: null,
        'assigned_to'   => dist_text(dist_p($request, 'assigned_to', '')),
        'note'          => dist_text(dist_p($request, 'note', ''), 255),
        'status'        => in_array(dist_p($request, 'status', ''), ['active', 'disposed'], true) ? dist_p($request, 'status') : 'active',
    ];
    if (!$data['name']) return dist_err('Enter the asset name.');

    if ($id) {
        $where = dist_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id']);
        $where[] = ['id = %d', $id];
        if (!$wpdb->get_var("SELECT id FROM " . dist_t('assets') . dist_where($where))) return dist_err('Asset not found.', 404);
        $wpdb->update(dist_t('assets'), $data, ['id' => $id]);
        return dist_ok(['id' => $id, 'message' => 'Asset updated.']);
    }
    $branch_id = dist_branch_required($ctx, $request);
    if (!$branch_id) return dist_err('Choose a branch.');
    $data += ['company_id' => $ctx['company_id'], 'branch_id' => $branch_id, 'created_at' => dist_now()];
    $wpdb->insert(dist_t('assets'), $data);
    return dist_ok(['id' => (int) $wpdb->insert_id, 'message' => 'Asset added.']);
}

function dist_assets_delete($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id']);
    $where[] = ['id = %d', intval(dist_p($request, 'id', 0))];
    $id = $wpdb->get_var("SELECT id FROM " . dist_t('assets') . dist_where($where));
    if (!$id) return dist_err('Asset not found.', 404);
    $wpdb->delete(dist_t('assets'), ['id' => $id]);
    return dist_ok(['message' => 'Asset deleted.']);
}

/* ============================================================
 * ATTENDANCE
 *   Branch admins and order bookers mark attendance once a day, from anywhere. The server
 *   records the date and time (its own clock), the internet IP it sees, the public IP the
 *   phone reports (phone_ip: the server can see a CDN's address instead) and the device.
 *   Head office sees everyone; a branch admin their branch; an order booker their own.
 * ============================================================ */

// The visitor's IP, recorded with attendance. The site sits behind a CDN / proxy, which
// adds the address it saw as the LAST X-Forwarded-For entry (earlier entries can be sent
// by the phone). Set DIST_TRUST_PROXY to false in wp-config.php if there is no proxy.
function dist_client_ip() {
    $remote = trim($_SERVER['REMOTE_ADDR'] ?? '');
    $trust = !defined('DIST_TRUST_PROXY') || DIST_TRUST_PROXY;
    if ($trust && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
        $parts = array_map('trim', explode(',', (string) $_SERVER['HTTP_X_FORWARDED_FOR']));
        $last = end($parts);
        if (filter_var($last, FILTER_VALIDATE_IP)) return $last;
    }
    return filter_var($remote, FILTER_VALIDATE_IP) ? $remote : '';
}

// Order bookers: does their IP that day match their branch admin's? true / false, or null
// when the branch admin didn't mark that day (branch admins themselves get null too).
// $admin_ips: "branch_id|date" => [IPs the branch admin(s) marked from]
function dist_attendance_row($a, $names, $admin_ips = []) {
    $ip = $a->phone_ip ?: $a->ip;
    $match = null;
    if ($a->role === 'distributor_supplier') {
        $k = $a->branch_id . '|' . $a->att_date;
        if (isset($admin_ips[$k])) $match = in_array($ip, $admin_ips[$k], true);
    }
    return [
        'ip_match' => $match,
        'id' => (int) $a->id, 'user_id' => (int) $a->user_id, 'name' => dist_user_name($a->user_id),
        'role' => $a->role, 'branch_id' => (int) $a->branch_id, 'branch_name' => $names[(int) $a->branch_id] ?? '',
        'date' => $a->att_date, 'marked_at' => $a->marked_at, 'device' => $a->device,
        // The phone's own public IP when it reported one, else what the server saw
        'ip' => $a->phone_ip ?: $a->ip, 'server_ip' => $a->ip, 'phone_ip' => $a->phone_ip,
    ];
}

// GET /attendance/today — my mark for today, if any
function dist_attendance_today($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $out = ['date' => dist_today(), 'can_mark' => !dist_is_super($ctx), 'record' => null];
    if (dist_is_super($ctx)) return dist_ok($out);
    $a = $wpdb->get_row($wpdb->prepare(
        "SELECT * FROM " . dist_t('attendance') . " WHERE user_id = %d AND att_date = %s", $ctx['user_id'], dist_today()
    ));
    if ($a) $out['record'] = dist_attendance_row($a, dist_branch_names($ctx['company_id']));
    return dist_ok($out);
}

// POST /attendance/mark — device (e.g. "Samsung A15 · Android 14") and phone_ip (the
// phone's public IP, looked up by the app), both optional
function dist_attendance_mark($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $ip = dist_client_ip();
    $today = dist_today();
    $t = dist_t('attendance');
    $done = $wpdb->get_var($wpdb->prepare("SELECT marked_at FROM $t WHERE user_id = %d AND att_date = %s", $ctx['user_id'], $today));
    if ($done) return dist_err('Attendance already marked today at ' . date('g:i A', strtotime($done)) . '.');
    $ok = $wpdb->insert($t, [
        'company_id' => $ctx['company_id'], 'branch_id' => $ctx['branch_id'], 'user_id' => $ctx['user_id'], 'role' => $ctx['role'],
        'att_date' => $today, 'marked_at' => dist_now(), 'ip' => $ip,
        'phone_ip' => filter_var(trim((string) dist_p($request, 'phone_ip', '')), FILTER_VALIDATE_IP) ?: '',
        'device' => dist_text(dist_p($request, 'device', ''), 191),
        'user_agent' => mb_substr(sanitize_text_field($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255),
    ]);
    if (!$ok) {
        // A double tap hits the unique key: then it really is marked; anything else is a real error
        $done = $wpdb->get_var($wpdb->prepare("SELECT marked_at FROM $t WHERE user_id = %d AND att_date = %s", $ctx['user_id'], $today));
        if ($done) return dist_err('Attendance already marked today at ' . date('g:i A', strtotime($done)) . '.');
        error_log('dist attendance mark failed: ' . $wpdb->last_error);
        return dist_err('Could not save attendance. Please try again.' . ($wpdb->last_error ? ' (' . $wpdb->last_error . ')' : ''), 500);
    }
    return dist_ok(['message' => 'Attendance marked at ' . date('g:i A', strtotime(dist_now())) . '.']);
}

/*
  GET /attendance
    from, to (date), branch_id (head office), user_id (admins), page
  → records (newest first) and, for admins, people: days present per person in the range
*/
function dist_attendance_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_scope_parts($ctx, dist_branch_scope($ctx, $request), 'a');
    if (dist_is_supplier($ctx)) {
        $where[] = ['a.user_id = %d', $ctx['user_id']];
    } elseif ($uid = intval(dist_p($request, 'user_id', 0))) {
        $where[] = ['a.user_id = %d', $uid];
    }
    $from = dist_date_param(dist_p($request, 'from'));
    $to   = dist_date_param(dist_p($request, 'to'));
    if ($from) $where[] = ['a.att_date >= %s', $from];
    if ($to)   $where[] = ['a.att_date <= %s', $to];

    $page = dist_page($request);
    $offset = ($page - 1) * DIST_PER_PAGE;
    $t = dist_t('attendance');
    $rows = $wpdb->get_results("SELECT a.* FROM $t a" . dist_where($where) . " ORDER BY a.att_date DESC, a.marked_at DESC LIMIT " . DIST_PER_PAGE . " OFFSET $offset");
    $names = dist_branch_names($ctx['company_id']);

    // Branch admins' IPs on the same days, to check each order booker's against
    $admin_ips = [];
    $pairs = [];
    foreach ($rows as $a) if ($a->role === 'distributor_supplier') $pairs[$a->branch_id . '|' . $a->att_date] = [(int) $a->branch_id, $a->att_date];
    if ($pairs) {
        $or = implode(' OR ', array_map(function ($pr) use ($wpdb) {
            return $wpdb->prepare('(branch_id = %d AND att_date = %s)', $pr[0], $pr[1]);
        }, array_values($pairs)));
        foreach ($wpdb->get_results($wpdb->prepare(
            "SELECT branch_id, att_date, ip, phone_ip FROM $t WHERE company_id = %d AND role = 'distributor_branch_admin' AND ($or)", $ctx['company_id']
        )) as $ad) {
            $admin_ips[$ad->branch_id . '|' . $ad->att_date][] = $ad->phone_ip ?: $ad->ip;
        }
    }
    $people = [];
    if (!dist_is_supplier($ctx)) {
        foreach ($wpdb->get_results(
            "SELECT a.user_id, a.role, a.branch_id, COUNT(*) AS days, MIN(TIME(a.marked_at)) AS earliest, MAX(TIME(a.marked_at)) AS latest
             FROM $t a" . dist_where($where) . " GROUP BY a.user_id, a.role, a.branch_id ORDER BY days DESC LIMIT 500"
        ) as $p) {
            $people[] = ['user_id' => (int) $p->user_id, 'name' => dist_user_name($p->user_id), 'role' => $p->role,
                'branch_name' => $names[(int) $p->branch_id] ?? '', 'days' => (int) $p->days, 'earliest' => $p->earliest, 'latest' => $p->latest];
        }
    }
    return dist_ok([
        'records'  => array_map(function ($a) use ($names, $admin_ips) { return dist_attendance_row($a, $names, $admin_ips); }, $rows),
        'people'   => $people,
        'total'    => (int) $wpdb->get_var("SELECT COUNT(*) FROM $t a" . dist_where($where)),
        'page'     => $page,
        'has_more' => count($rows) === DIST_PER_PAGE,
    ]);
}

/* ============================================================
 * SUPPLIER ROUTES
 *   A route is the ordered list of shops one supplier visits, either every week on a
 *   weekday (1 = Mon … 7 = Sun) or on one date. A supplier has at most one weekly route
 *   per weekday and one route per date; on a date with a dated route, that one replaces
 *   the weekly route. Each stop keeps its own road / address (prefilled from the shop).
 *   Suppliers see and manage only their own routes; branch admins every supplier in
 *   their branch; head office every branch.
 * ============================================================ */

function dist_weekday_name($n) {
    $names = [1 => 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    return $names[(int) $n] ?? '';
}

// The branch of a supplier this user may plan routes for, or 0
function dist_route_supplier_branch($ctx, $supplier_id) {
    if (dist_is_supplier($ctx)) return $supplier_id === $ctx['user_id'] ? $ctx['branch_id'] : 0;
    $u = $supplier_id ? get_userdata($supplier_id) : null;
    if (!$u || dist_user_role($u) !== 'distributor_supplier') return 0;
    if (intval(get_user_meta($supplier_id, 'dist_company_id', true)) !== $ctx['company_id']) return 0;
    $branch_id = intval(get_user_meta($supplier_id, 'dist_branch_id', true));
    if (!dist_is_super($ctx) && $branch_id !== $ctx['branch_id']) return 0;
    return $branch_id;
}

function dist_find_route($ctx, $id) {
    global $wpdb;
    $where = dist_scope_parts($ctx, dist_is_super($ctx) ? 0 : $ctx['branch_id']);
    $where[] = ['id = %d', $id];
    if (dist_is_supplier($ctx)) $where[] = ['supplier_id = %d', $ctx['user_id']];
    return $wpdb->get_row("SELECT * FROM " . dist_t('routes') . dist_where($where));
}

function dist_route_row($r, $branch_names) {
    $roads = array_values(array_filter(array_map('trim', explode('|', (string) ($r->roads ?? '')))));
    return [
        'id'            => (int) $r->id,
        'supplier_id'   => (int) $r->supplier_id,
        'supplier_name' => dist_user_name($r->supplier_id),
        'branch_id'     => (int) $r->branch_id,
        'branch_name'   => $branch_names[(int) $r->branch_id] ?? '',
        'name'          => $r->name,
        'kind'          => $r->route_date ? 'dated' : 'weekly',
        'weekday'       => (int) $r->weekday,
        'weekday_name'  => dist_weekday_name($r->weekday),
        'route_date'    => $r->route_date,
        'note'          => $r->note,
        'stops'         => (int) ($r->stops ?? 0),
        'roads'         => array_slice($roads, 0, 5),
        'updated_at'    => $r->updated_at,
    ];
}

/*
  GET /routes
    supplier_id  — admins: one supplier (suppliers always get their own)
    kind         — weekly | dated (blank = both)
    weekday      — 1..7, weekly routes for that day
    date         — YYYY-MM-DD: the routes that apply that day (the dated route if a
                   supplier has one, otherwise their weekly route for that weekday)
*/
function dist_routes_list($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $t = dist_t('routes');
    $where = dist_scope_parts($ctx, dist_branch_scope($ctx, $request), 'r');
    if (dist_is_supplier($ctx)) {
        $where[] = ['r.supplier_id = %d', $ctx['user_id']];
    } elseif ($sid = intval(dist_p($request, 'supplier_id', 0))) {
        $where[] = ['r.supplier_id = %d', $sid];
    }

    $date = dist_date_param(dist_p($request, 'date', ''));
    $kind = dist_p($request, 'kind', '');
    $weekday = intval(dist_p($request, 'weekday', 0));
    if ($date) {
        $wd = (int) date('N', strtotime($date));
        $where[] = ["(r.route_date = %s OR (r.route_date IS NULL AND r.weekday = %d AND NOT EXISTS (
            SELECT 1 FROM $t d WHERE d.supplier_id = r.supplier_id AND d.route_date = %s)))", $date, $wd, $date];
    } else {
        if ($kind === 'weekly') $where[] = ['r.route_date IS NULL'];
        if ($kind === 'dated')  $where[] = ['r.route_date IS NOT NULL'];
        if ($weekday >= 1 && $weekday <= 7) $where[] = ['r.route_date IS NULL AND r.weekday = %d', $weekday];
    }

    $s = dist_t('route_stops');
    $rows = $wpdb->get_results(
        "SELECT r.*,
            (SELECT COUNT(*) FROM $s st WHERE st.route_id = r.id) AS stops,
            (SELECT GROUP_CONCAT(DISTINCT st.road ORDER BY st.sort_order SEPARATOR '|') FROM $s st WHERE st.route_id = r.id AND st.road <> '') AS roads
         FROM $t r" . dist_where($where) .
        " ORDER BY (r.route_date IS NULL) DESC, r.weekday ASC, r.route_date DESC, r.id ASC LIMIT 500"
    );
    $names = dist_branch_names($ctx['company_id']);
    return dist_ok(['routes' => array_map(function ($r) use ($names) { return dist_route_row($r, $names); }, $rows)]);
}

function dist_route_view($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $r = dist_find_route($ctx, intval(dist_p($request, 'id', 0)));
    if (!$r) return dist_err('Route not found.', 404);

    $stops = $wpdb->get_results($wpdb->prepare(
        "SELECT st.id AS stop_id, st.sort_order, st.road, s.*, " . dist_shop_balance_sql() . "
         FROM " . dist_t('route_stops') . " st
         JOIN " . dist_t('shops') . " s ON s.id = st.shop_id
         WHERE st.route_id = %d ORDER BY st.sort_order ASC, st.id ASC",
        $r->id
    ));
    $names = dist_branch_names($ctx['company_id']);
    $r->stops = count($stops);
    $row = dist_route_row($r, $names);
    $row['shops'] = array_map(function ($x) use ($names) {
        return dist_shop_row($x, $names) + ['road' => $x->road];
    }, $stops);
    $row['roads'] = array_values(array_unique(array_filter(array_map(function ($x) { return trim($x->road); }, $stops))));
    return dist_ok(['route' => $row]);
}

/*
  POST /routes/save
    id?, supplier_id (admins), kind (weekly|dated), weekday (1..7) or route_date,
    name?, note?, stops: [{ shop_id, road }] in visiting order
*/
function dist_route_save($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $id = intval(dist_p($request, 'id', 0));
    $existing = null;
    if ($id) {
        $existing = dist_find_route($ctx, $id);
        if (!$existing) return dist_err('Route not found.', 404);
    }

    $supplier_id = dist_is_supplier($ctx) ? $ctx['user_id'] : intval(dist_p($request, 'supplier_id', $existing ? $existing->supplier_id : 0));
    if (!$supplier_id) return dist_err('Choose the order booker.');
    $branch_id = dist_route_supplier_branch($ctx, $supplier_id);
    if (!$branch_id) return dist_err('Order booker not found.', 404);

    $kind = dist_p($request, 'kind', 'weekly') === 'dated' ? 'dated' : 'weekly';
    $route_date = null;
    $weekday = 0;
    if ($kind === 'dated') {
        $route_date = dist_date_param(dist_p($request, 'route_date', ''));
        if (!$route_date) return dist_err('Enter the date (YYYY-MM-DD).');
    } else {
        $weekday = intval(dist_p($request, 'weekday', 0));
        if ($weekday < 1 || $weekday > 7) return dist_err('Choose the day.');
    }

    // Stops: known shops of the supplier's branch, each once, in the order sent
    $raw = dist_p($request, 'stops', []);
    if (!is_array($raw)) $raw = [];
    $stops = [];
    foreach ($raw as $st) {
        $sid = intval(is_array($st) ? ($st['shop_id'] ?? 0) : 0);
        if (!$sid || isset($stops[$sid])) continue;
        $stops[$sid] = dist_text($st['road'] ?? '', 255);
    }
    if (!$stops) return dist_err('Add at least one shop to the route.');
    $ids = implode(',', array_map('intval', array_keys($stops)));
    $found = $wpdb->get_col($wpdb->prepare(
        "SELECT id FROM " . dist_t('shops') . " WHERE id IN ($ids) AND company_id = %d AND branch_id = %d AND supplier_id = %d",
        $ctx['company_id'], $branch_id, $supplier_id
    ));
    if (count($found) !== count($stops)) return dist_err('Some shops are not assigned to this order booker. Assign them to the order booker first.');

    // One weekly route per weekday and one route per date, per supplier
    $t = dist_t('routes');
    $clash = $kind === 'dated'
        ? $wpdb->get_var($wpdb->prepare("SELECT id FROM $t WHERE supplier_id = %d AND route_date = %s AND id <> %d", $supplier_id, $route_date, $id))
        : $wpdb->get_var($wpdb->prepare("SELECT id FROM $t WHERE supplier_id = %d AND route_date IS NULL AND weekday = %d AND id <> %d", $supplier_id, $weekday, $id));
    if ($clash) {
        $when = $kind === 'dated' ? $route_date : dist_weekday_name($weekday);
        return dist_err(dist_user_name($supplier_id) . " already has a route for $when. Open that one to change it.", 409, ['route_id' => (int) $clash]);
    }

    $data = [
        'supplier_id' => $supplier_id,
        'branch_id'   => $branch_id,
        'name'        => dist_text(dist_p($request, 'name', '')),
        'weekday'     => $weekday,
        'route_date'  => $route_date,
        'note'        => dist_text(dist_p($request, 'note', ''), 255),
        'updated_at'  => dist_now(),
    ];

    $wpdb->query('START TRANSACTION');
    if ($existing) {
        $ok = $wpdb->update($t, $data, ['id' => $id]) !== false;
        $wpdb->delete(dist_t('route_stops'), ['route_id' => $id]);
    } else {
        $data += ['company_id' => $ctx['company_id'], 'created_by' => $ctx['user_id'], 'created_at' => dist_now()];
        $ok = (bool) $wpdb->insert($t, $data);
        $id = (int) $wpdb->insert_id;
    }
    $n = 0;
    foreach ($stops as $sid => $road) {
        if (!$ok) break;
        $ok = (bool) $wpdb->insert(dist_t('route_stops'), ['route_id' => $id, 'shop_id' => $sid, 'sort_order' => $n++, 'road' => $road]);
    }
    if (!$ok) {
        $wpdb->query('ROLLBACK');
        return dist_err('Could not save the route. Please try again.', 500);
    }
    $wpdb->query('COMMIT');
    return dist_ok(['id' => $id, 'message' => $existing ? 'Route updated.' : 'Route added.']);
}

function dist_route_delete($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $r = dist_find_route($ctx, intval(dist_p($request, 'id', 0)));
    if (!$r) return dist_err('Route not found.', 404);
    $wpdb->delete(dist_t('route_stops'), ['route_id' => $r->id]);
    $wpdb->delete(dist_t('routes'), ['id' => $r->id]);
    return dist_ok(['message' => 'Route deleted.']);
}

/* ============================================================
 * REPORTS
 * ============================================================ */

// Revenue of an order: what the shop owes minus tax (tax isn't income)
const DIST_SALES_SQL = '(o.total - o.tax_amount)';

// Gross (before any discount), discounts, service, tax and net sales for a WHERE
function dist_sales_totals_sql() {
    return "COUNT(*) AS orders,
            COALESCE(SUM(o.subtotal + o.items_discount),0) AS gross,
            COALESCE(SUM(o.discount + o.items_discount),0) AS discount,
            COALESCE(SUM(o.service_amount),0) AS service,
            COALESCE(SUM(o.tax_amount),0) AS tax,
            COALESCE(SUM(" . DIST_SALES_SQL . "),0) AS sales,
            COALESCE(SUM(o.cost_total),0) AS cost";
}

// Sales totals for confirmed/delivered orders, dated by confirmation
function dist_sales_where($ctx, $request) {
    $branch_id = dist_branch_scope($ctx, $request);
    $where = dist_scope_parts($ctx, $branch_id, 'o');
    $where[] = ["o.status IN ('confirmed','delivered')"];
    if (dist_is_supplier($ctx)) {
        $where[] = ['o.supplier_id = %d', $ctx['user_id']];
    } else {
        $sup = intval(dist_p($request, 'supplier_id', 0));
        if ($sup) $where[] = ['o.supplier_id = %d', $sup];
    }
    return array_merge($where, dist_date_parts($request, 'o.confirmed_at'));
}

function dist_report_sales($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $group = dist_p($request, 'group', 'day');
    $where = dist_sales_where($ctx, $request);
    $o = dist_t('orders');
    $oi = dist_t('order_items');

    $summary = $wpdb->get_row("SELECT " . dist_sales_totals_sql() . " FROM $o o" . dist_where($where));

    // Item / category groups need line-level data: each line after its own discount,
    // with the order discount spread by line share (tax and service charge belong to the order)
    if (in_array($group, ['item', 'category'], true)) {
        $key = $group === 'item' ? 'oi.item_id' : 'COALESCE(i.category_id, 0)';
        $label = $group === 'item' ? 'MAX(oi.item_name)' : "COALESCE(MAX(c.name), 'Uncategorised')";
        $rows = $wpdb->get_results(
            "SELECT $key AS k, $label AS label, COUNT(DISTINCT o.id) AS orders, SUM(oi.qty) AS qty,
                    SUM(oi.line_total * (CASE WHEN o.subtotal > 0 THEN (o.subtotal - o.discount) / o.subtotal ELSE 1 END)) AS sales,
                    SUM(oi.cost * oi.qty) AS cost
             FROM $oi oi JOIN $o o ON o.id = oi.order_id
             LEFT JOIN " . dist_t('items') . " i ON i.id = oi.item_id
             LEFT JOIN " . dist_t('categories') . " c ON c.id = i.category_id" .
            dist_where($where) . " GROUP BY k ORDER BY sales DESC LIMIT 500"
        );
    } else {
        $map = [
            'day'      => ['DATE(o.confirmed_at)', 'MAX(DATE(o.confirmed_at))', 'k DESC'],
            'month'    => ["DATE_FORMAT(o.confirmed_at, '%Y-%m')", "MAX(DATE_FORMAT(o.confirmed_at, '%Y-%m'))", 'k DESC'],
            'branch'   => ['o.branch_id', 'MAX(b.name)', 'sales DESC'],
            'supplier' => ['o.supplier_id', 'MAX(o.supplier_id)', 'sales DESC'],
            'shop'     => ['o.shop_id', 'MAX(s.name)', 'sales DESC'],
        ];
        list($key, $label, $order) = $map[$group] ?? $map['day'];
        $rows = $wpdb->get_results(
            "SELECT $key AS k, $label AS label, COUNT(*) AS orders, NULL AS qty, SUM(" . DIST_SALES_SQL . ") AS sales, SUM(o.cost_total) AS cost
             FROM $o o
             LEFT JOIN " . dist_t('branches') . " b ON b.id = o.branch_id
             LEFT JOIN " . dist_t('shops') . " s ON s.id = o.shop_id" .
            dist_where($where) . " GROUP BY k ORDER BY $order LIMIT 500"
        );
        if ($group === 'supplier') {
            foreach ($rows as $r) $r->label = dist_user_name($r->k) ?: 'Admin';
        }
    }

    $hide_cost = !dist_can_see_profit($ctx);
    $out = array_map(function ($r) use ($hide_cost) {
        $row = ['key' => $r->k, 'label' => (string) $r->label, 'orders' => (int) $r->orders,
                'qty' => $r->qty === null ? null : dist_qty($r->qty), 'sales' => dist_money($r->sales)];
        if (!$hide_cost) {
            $row['cost'] = dist_money($r->cost);
            $row['profit'] = dist_money($r->sales - $r->cost);
        }
        return $row;
    }, $rows);

    $sum = [
        'orders' => (int) $summary->orders, 'gross' => dist_money($summary->gross),
        'discount' => dist_money($summary->discount), 'service' => dist_money($summary->service),
        'tax' => dist_money($summary->tax), 'sales' => dist_money($summary->sales),
    ];
    if (!$hide_cost) {
        $sum['cost'] = dist_money($summary->cost);
        $sum['profit'] = dist_money($summary->sales - $summary->cost);
    }
    return dist_ok(['summary' => $sum, 'rows' => $out, 'group' => $group]);
}

function dist_pl_for($ctx, $request, $branch_id) {
    global $wpdb;
    $req = clone $request;
    $req->set_param('branch_id', $branch_id);
    $where = dist_sales_where($ctx, $req);
    $s = $wpdb->get_row("SELECT " . dist_sales_totals_sql() . " FROM " . dist_t('orders') . " o" . dist_where($where));

    $ew = dist_scope_parts($ctx, $branch_id, 'e');
    $from = dist_date_param(dist_p($request, 'from'));
    $to   = dist_date_param(dist_p($request, 'to'));
    if ($from) $ew[] = ['e.expense_date >= %s', $from];
    if ($to)   $ew[] = ['e.expense_date <= %s', $to];
    $exp = $wpdb->get_results(
        "SELECT e.category, SUM(e.amount) AS amount FROM " . dist_t('expenses') . " e" . dist_where($ew) .
        " GROUP BY e.category ORDER BY amount DESC"
    );
    $exp_total = 0;
    foreach ($exp as $e) $exp_total += (float) $e->amount;

    $pw = dist_scope_parts($ctx, $branch_id, 'p');
    if ($from) $pw[] = ['p.paid_at >= %s', $from];
    if ($to)   $pw[] = ['p.paid_at <= %s', $to];
    $collected = (float) $wpdb->get_var("SELECT COALESCE(SUM(p.amount),0) FROM " . dist_t('payments') . " p" . dist_where($pw));

    $gross_profit = (float) $s->sales - (float) $s->cost;
    return [
        'orders'        => (int) $s->orders,
        'gross_sales'   => dist_money($s->gross),
        'discount'      => dist_money($s->discount),
        'service'       => dist_money($s->service),
        'net_sales'     => dist_money($s->sales),
        'tax'           => dist_money($s->tax),
        'cogs'          => dist_money($s->cost),
        'gross_profit'  => dist_money($gross_profit),
        'expenses'      => dist_money($exp_total),
        'expense_breakdown' => array_map(function ($e) {
            return ['category' => $e->category, 'amount' => dist_money($e->amount)];
        }, $exp),
        'net_profit'    => dist_money($gross_profit - $exp_total),
        'collected'     => dist_money($collected),
    ];
}

function dist_report_profit_loss($request) {
    $ctx = dist_ctx();
    if (!dist_can_see_profit($ctx)) return dist_err('Head office has turned off profit reports for branch admins.', 403);
    $branch_id = dist_branch_scope($ctx, $request);
    $result = ['total' => dist_pl_for($ctx, $request, $branch_id)];

    if (dist_is_super($ctx) && !$branch_id) {
        $result['branches'] = [];
        foreach (dist_branch_names($ctx['company_id']) as $bid => $name) {
            $row = dist_pl_for($ctx, $request, $bid);
            unset($row['expense_breakdown']);
            $result['branches'][] = array_merge(['branch_id' => $bid, 'branch_name' => $name], $row);
        }
    }
    return dist_ok($result);
}

function dist_report_collections($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $where = dist_payments_where($ctx, $request);
    $group = dist_p($request, 'group', 'day');
    $p = dist_t('payments');

    if ($group === 'supplier' && !dist_is_supplier($ctx)) {
        $rows = $wpdb->get_results("SELECT p.collected_by AS k, COUNT(*) AS count, SUM(p.amount) AS amount FROM $p p" .
            dist_where($where) . " GROUP BY k ORDER BY amount DESC");
        foreach ($rows as $r) $r->label = dist_user_name($r->k) ?: 'Admin';
    } elseif ($group === 'method') {
        $rows = $wpdb->get_results("SELECT p.method AS k, MAX(p.method) AS label, COUNT(*) AS count, SUM(p.amount) AS amount FROM $p p" .
            dist_where($where) . " GROUP BY k ORDER BY amount DESC");
    } else {
        $rows = $wpdb->get_results("SELECT p.paid_at AS k, MAX(p.paid_at) AS label, COUNT(*) AS count, SUM(p.amount) AS amount FROM $p p" .
            dist_where($where) . " GROUP BY k ORDER BY k DESC LIMIT 400");
    }
    $total = 0;
    $out = array_map(function ($r) use (&$total) {
        $total += (float) $r->amount;
        return ['key' => $r->k, 'label' => (string) $r->label, 'count' => (int) $r->count, 'amount' => dist_money($r->amount)];
    }, $rows);
    return dist_ok(['rows' => $out, 'total' => dist_money($total)]);
}

/* ============================================================
 * DASHBOARD
 * ============================================================ */

function dist_dashboard($request) {
    global $wpdb;
    $ctx = dist_ctx();
    $branch_id = dist_branch_scope($ctx, $request);
    if (!dist_date_param(dist_p($request, 'from'))) $request->set_param('from', dist_today());
    if (!dist_date_param(dist_p($request, 'to')))   $request->set_param('to', dist_today());

    $o = dist_t('orders');
    $is_sup = dist_is_supplier($ctx);

    // Orders booked in the period, by status
    $ow = dist_scope_parts($ctx, $branch_id, 'o');
    if ($is_sup) $ow[] = ['o.supplier_id = %d', $ctx['user_id']];
    $booked = $wpdb->get_results("SELECT o.status, COUNT(*) AS n, COALESCE(SUM(o.total),0) AS total FROM $o o" .
        dist_where(array_merge($ow, dist_date_parts($request, 'o.created_at'))) . " GROUP BY o.status");
    $by_status = array_fill_keys(dist_order_statuses(), ['count' => 0, 'total' => 0]);
    foreach ($booked as $b) $by_status[$b->status] = ['count' => (int) $b->n, 'total' => dist_money($b->total)];

    // All pending orders, regardless of date — they need action
    $pending_all = (int) $wpdb->get_var("SELECT COUNT(*) FROM $o o" . dist_where(array_merge($ow, [['o.status = %s', 'pending']])));

    $sales = $wpdb->get_row("SELECT COUNT(*) AS n, COALESCE(SUM(" . DIST_SALES_SQL . "),0) AS sales, COALESCE(SUM(o.cost_total),0) AS cost FROM $o o" .
        dist_where(dist_sales_where($ctx, $request)));

    $pw = dist_payments_where($ctx, $request);
    $collected = (float) $wpdb->get_var("SELECT COALESCE(SUM(p.amount),0) FROM " . dist_t('payments') . " p" . dist_where($pw));

    $expenses = 0;
    if (!$is_sup) {
        $ew = dist_expenses_where($ctx, $request);
        $expenses = (float) $wpdb->get_var("SELECT COALESCE(SUM(e.amount),0) FROM " . dist_t('expenses') . " e" . dist_where($ew));
    }

    // Outstanding credit across the scope (all time)
    $sw = dist_shop_scope_parts($ctx, $branch_id, 's');
    $credit = $wpdb->get_row(
        "SELECT COALESCE(SUM(x.billed - x.paid),0) AS balance, SUM(CASE WHEN x.billed - x.paid >= 0.01 THEN 1 ELSE 0 END) AS shops
         FROM (SELECT s.id, " . dist_shop_balance_sql() . " FROM " . dist_t('shops') . " s" . dist_where($sw) . ") x"
    );

    $data = [
        'from'          => dist_p($request, 'from'),
        'to'            => dist_p($request, 'to'),
        'orders'        => $by_status,
        'pending_all'   => $pending_all,
        'sales'         => dist_money($sales->sales),
        'sales_orders'  => (int) $sales->n,
        'collected'     => dist_money($collected),
        'credit_balance'=> dist_money($credit->balance),
        'credit_shops'  => (int) $credit->shops,
    ];

    if (!$is_sup) {
        $data['expenses'] = dist_money($expenses);
        if (dist_can_see_profit($ctx)) {
            $data['cost'] = dist_money($sales->cost);
            $data['gross_profit'] = dist_money($sales->sales - $sales->cost);
            $data['net_profit'] = dist_money($sales->sales - $sales->cost - $expenses);
        }

        $stw = [['st.company_id = %d', $ctx['company_id']]];
        if ($branch_id) $stw[] = ['st.branch_id = %d', $branch_id];
        $stock = $wpdb->get_row(
            "SELECT COALESCE(SUM(st.qty * i.cost_price),0) AS value,
                    SUM(CASE WHEN st.qty <= i.low_stock THEN 1 ELSE 0 END) AS low
             FROM " . dist_t('stock') . " st JOIN " . dist_t('items') . " i ON i.id = st.item_id AND i.status = 'active'" . dist_where($stw)
        );
        $data['stock_value'] = dist_money($stock->value);
        $data['low_stock'] = (int) $stock->low;
    }

    if (dist_is_super($ctx) && !$branch_id) {
        $data['branches'] = [];
        foreach (dist_branch_names($ctx['company_id']) as $bid => $name) {
            $r = clone $request;
            $r->set_param('branch_id', $bid);
            $s = $wpdb->get_row("SELECT COALESCE(SUM(" . DIST_SALES_SQL . "),0) AS sales, COALESCE(SUM(o.cost_total),0) AS cost, COUNT(*) AS n FROM $o o" .
                dist_where(dist_sales_where($ctx, $r)));
            $pend = (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM $o WHERE branch_id = %d AND status = 'pending'", $bid));
            $data['branches'][] = [
                'branch_id' => $bid, 'branch_name' => $name, 'orders' => (int) $s->n,
                'sales' => dist_money($s->sales), 'profit' => dist_money($s->sales - $s->cost), 'pending' => $pend,
            ];
        }
    }

    return dist_ok(['dashboard' => $data]);
}

/* ============================================================
 * WP ADMIN: subscription fields on the superadmin's profile
 * ============================================================ */

function dist_admin_profile_fields($user) {
    if (!current_user_can('manage_options')) return;
    $is_super = dist_user_role($user) === 'distributor_superadmin';
    ?>
    <h2>Distributor App</h2>
    <?php if (!$is_super): ?>
        <p class="description">Set this user's role to <strong>Distributor Superadmin</strong> to make them a distributor company. Branch admins and suppliers are created from the app.</p>
    <?php else: ?>
    <table class="form-table">
        <tr>
            <th><label for="dist_company_name">Company name</label></th>
            <td><input type="text" name="dist_company_name" id="dist_company_name" class="regular-text" value="<?php echo esc_attr(get_user_meta($user->ID, 'dist_company_name', true)); ?>"></td>
        </tr>
        <tr>
            <th><label for="dist_currency">Currency symbol</label></th>
            <td><input type="text" name="dist_currency" id="dist_currency" class="small-text" value="<?php echo esc_attr(get_user_meta($user->ID, 'dist_currency', true) ?: 'Rs'); ?>"></td>
        </tr>
        <tr>
            <th><label for="dist_support_phone">Support phone</label></th>
            <td><input type="text" name="dist_support_phone" id="dist_support_phone" class="regular-text" value="<?php echo esc_attr(get_user_meta($user->ID, 'dist_support_phone', true)); ?>">
                <p class="description">Printed on bills. The company can also change this, the caption and the logo in the app.</p></td>
        </tr>
        <tr>
            <th><label for="dist_bill_caption">Bill caption</label></th>
            <td><textarea name="dist_bill_caption" id="dist_bill_caption" rows="2" class="large-text"><?php echo esc_textarea(get_user_meta($user->ID, 'dist_bill_caption', true)); ?></textarea>
                <?php if ($logo = dist_company_logo_url($user->ID)): ?><p><img src="<?php echo esc_url($logo); ?>" alt="" style="max-height:60px"></p><?php endif; ?></td>
        </tr>
        <tr>
            <th><label for="dist_subscription_status">Subscription</label></th>
            <td>
                <?php $st = get_user_meta($user->ID, 'dist_subscription_status', true) ?: 'active'; ?>
                <select name="dist_subscription_status" id="dist_subscription_status">
                    <option value="active" <?php selected($st, 'active'); ?>>Active</option>
                    <option value="suspended" <?php selected($st, 'suspended'); ?>>Suspended</option>
                </select>
            </td>
        </tr>
        <tr>
            <th><label for="dist_subscription_until">Paid until</label></th>
            <td>
                <input type="date" name="dist_subscription_until" id="dist_subscription_until" value="<?php echo esc_attr(get_user_meta($user->ID, 'dist_subscription_until', true)); ?>">
                <p class="description">After this date the company, its branches and order bookers can't log in. Leave empty for no expiry.</p>
            </td>
        </tr>
        <tr>
            <th><label for="dist_max_branches">Max branches</label></th>
            <td><input type="number" min="0" name="dist_max_branches" id="dist_max_branches" class="small-text" value="<?php echo esc_attr((int) get_user_meta($user->ID, 'dist_max_branches', true)); ?>"> <span class="description">0 = unlimited</span></td>
        </tr>
    </table>
    <?php endif;
}
add_action('show_user_profile', 'dist_admin_profile_fields');
add_action('edit_user_profile', 'dist_admin_profile_fields');

function dist_admin_profile_save($user_id) {
    if (!current_user_can('manage_options') || !isset($_POST['dist_subscription_status'])) return;
    update_user_meta($user_id, 'dist_company_name', sanitize_text_field(wp_unslash($_POST['dist_company_name'] ?? '')));
    update_user_meta($user_id, 'dist_currency', sanitize_text_field(wp_unslash($_POST['dist_currency'] ?? 'Rs')));
    update_user_meta($user_id, 'dist_subscription_status', $_POST['dist_subscription_status'] === 'suspended' ? 'suspended' : 'active');
    update_user_meta($user_id, 'dist_subscription_until', dist_date_param(wp_unslash($_POST['dist_subscription_until'] ?? '')));
    update_user_meta($user_id, 'dist_max_branches', max(0, intval($_POST['dist_max_branches'] ?? 0)));
    update_user_meta($user_id, 'dist_support_phone', mb_substr(sanitize_text_field(wp_unslash($_POST['dist_support_phone'] ?? '')), 0, 40));
    update_user_meta($user_id, 'dist_bill_caption', mb_substr(sanitize_textarea_field(wp_unslash($_POST['dist_bill_caption'] ?? '')), 0, 300));
}
add_action('personal_options_update', 'dist_admin_profile_save');
add_action('edit_user_profile_update', 'dist_admin_profile_save');

// WP admin → Users → Distributors: one overview of every subscribed company
add_action('admin_menu', function () {
    add_users_page('Distributors', 'Distributors', 'manage_options', 'dist-companies', 'dist_admin_companies_page');
});

function dist_admin_companies_page() {
    global $wpdb;
    $companies = get_users(['role' => 'distributor_superadmin', 'orderby' => 'registered', 'order' => 'DESC']);
    echo '<div class="wrap"><h1 class="wp-heading-inline">Distributors</h1>';
    echo ' <a class="page-title-action" href="' . esc_url(admin_url('user-new.php')) . '">Add distributor</a>';
    echo '<p>Create a user with the role <strong>Distributor Superadmin</strong>, then set the company name and subscription on their profile.</p>';
    echo '<table class="widefat striped"><thead><tr><th>Company</th><th>Login email</th><th>Branches</th><th>Order bookers</th><th>Subscription</th><th>Paid until</th></tr></thead><tbody>';
    if (!$companies) echo '<tr><td colspan="6">No distributors yet.</td></tr>';
    foreach ($companies as $c) {
        $branches = (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM " . dist_t('branches') . " WHERE company_id = %d", $c->ID));
        $suppliers = count(get_users(['role' => 'distributor_supplier', 'meta_key' => 'dist_company_id', 'meta_value' => $c->ID, 'fields' => 'ID']));
        $reason = dist_company_block_reason($c->ID);
        $max = (int) get_user_meta($c->ID, 'dist_max_branches', true);
        printf(
            '<tr><td><a href="%s"><strong>%s</strong></a></td><td>%s</td><td>%d%s</td><td>%d</td><td>%s</td><td>%s</td></tr>',
            esc_url(get_edit_user_link($c->ID)),
            esc_html(dist_company_name($c->ID)),
            esc_html($c->user_email),
            $branches,
            $max ? ' / ' . $max : '',
            $suppliers,
            $reason ? '<span style="color:#b32d2e">' . esc_html($reason) . '</span>' : '<span style="color:#008a20">Active</span>',
            esc_html(get_user_meta($c->ID, 'dist_subscription_until', true) ?: '—')
        );
    }
    echo '</tbody></table></div>';
}
