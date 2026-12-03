<?php
/**
 * WP admin → Users → Distributor Reset
 *
 * Wipes test data from the distributor app (wp_dist_* tables only) so a company
 * can start real use. Users (head office, branch admins, order bookers), branches,
 * categories and items (with the branches they're for) are never touched, nor the
 * company settings. "Select everything" ticks every group: everything else goes.
 * Admins only (manage_options), nonce-checked, and the admin must type DELETE.
 */

if (!defined('ABSPATH')) exit;

function dist_reset_groups() {
    return [
        'orders'    => ['Orders', 'All orders and their lines. Stock taken out by confirmed orders is put back.'],
        'payments'  => ['Shop payments', 'Money collected from shops (including payments taken when booking an order).'],
        'expenses'  => ['Expenses', 'All branch expenses.'],
        'purchases' => ['Purchases & vendor payments', 'Vendor invoices, their lines, vendor payments and receipt images. Stock added by purchases is taken back out.'],
        'damages'   => ['Damaged stock & damage outs', 'All damaged stock entries and damage outs to vendors. Stock they took out is put back (unless Stock is reset too).'],
        'stock'     => ['Stock', 'Set every item\'s stock to 0 and clear the stock history (including opening stock). Use this if you will count real stock in again.'],
        'attendance'=> ['Attendance', 'All attendance records.'],
        'routes'    => ['Routes', 'All order booker routes and their stops.'],
        'shops'     => ['Shops', 'All shops (customers) and their opening balances. Only runs if orders, payments and routes are deleted too, and no damaged stock is linked to a shop.'],
        'vendors'   => ['Vendors', 'All vendors and their opening balances. Only runs if purchases and damage outs are deleted too.'],
        'assets'    => ['Assets', 'All assets.'],
    ];
}

add_action('admin_menu', function () {
    add_users_page('Distributor Reset', 'Distributor Reset', 'manage_options', 'dist-reset', 'dist_reset_page');
});

function dist_reset_counts($company_id) {
    global $wpdb;
    $w = $company_id ? $wpdb->prepare('company_id = %d', $company_id) : '1=1';
    $c = function ($table) use ($wpdb, $w) {
        return (int) $wpdb->get_var("SELECT COUNT(*) FROM " . dist_t($table) . " WHERE $w");
    };
    return [
        'orders'    => $c('orders'),
        'payments'  => $c('payments'),
        'expenses'  => $c('expenses'),
        'purchases' => $c('purchases'),
        'damages'   => $c('damages'),
        'stock'     => $c('stock_moves'),
        'attendance'=> $c('attendance'),
        'routes'    => $c('routes'),
        'shops'     => $c('shops'),
        'vendors'   => $c('vendors'),
        'assets'    => $c('assets'),
    ];
}

function dist_reset_page() {
    if (!current_user_can('manage_options')) wp_die('Not allowed.');
    $companies = get_users(['role' => 'distributor_superadmin', 'orderby' => 'registered', 'order' => 'DESC']);
    $groups = dist_reset_groups();

    echo '<div class="wrap"><h1>Distributor Reset</h1>';
    echo '<p>Removes test data from the <strong>distributor app only</strong>. Kept always: logins (head office, branch admins, order bookers), branches, categories, items and company settings. POS, shop app and WooCommerce data are not touched.</p>';
    echo '<p style="color:#b32d2e"><strong>This cannot be undone.</strong> Take a database backup first.</p>';

    if (!empty($_GET['dist_reset_done'])) {
        $msg = get_transient('dist_reset_msg_' . get_current_user_id());
        delete_transient('dist_reset_msg_' . get_current_user_id());
        if ($msg) echo '<div class="notice notice-success"><p>' . wp_kses_post($msg) . '</p></div>';
    }
    if (!empty($_GET['dist_reset_error'])) {
        echo '<div class="notice notice-error"><p>' . esc_html(wp_unslash($_GET['dist_reset_error'])) . '</p></div>';
    }

    // Current data per company
    echo '<h2>Current data</h2><table class="widefat striped" style="max-width:1000px"><thead><tr><th>Company</th>';
    foreach ($groups as $g) echo '<th>' . esc_html($g[0]) . '</th>';
    echo '</tr></thead><tbody>';
    if (!$companies) echo '<tr><td colspan="' . (count($groups) + 1) . '">No distributors yet.</td></tr>';
    foreach ($companies as $co) {
        $counts = dist_reset_counts($co->ID);
        echo '<tr><td><strong>' . esc_html(dist_company_name($co->ID)) . '</strong></td>';
        foreach (array_keys($groups) as $k) echo '<td>' . (int) $counts[$k] . ($k === 'stock' ? ' moves' : '') . '</td>';
        echo '</tr>';
    }
    echo '</tbody></table>';

    // Reset form
    echo '<h2>Delete data</h2><form method="post" action="' . esc_url(admin_url('admin-post.php')) . '">';
    echo '<input type="hidden" name="action" value="dist_reset">';
    wp_nonce_field('dist_reset');
    echo '<table class="form-table"><tr><th>Company</th><td><select name="company_id" required>';
    echo '<option value="">— Choose —</option>';
    foreach ($companies as $co) echo '<option value="' . (int) $co->ID . '">' . esc_html(dist_company_name($co->ID)) . '</option>';
    echo '<option value="all">ALL distributor companies</option>';
    echo '</select></td></tr>';
    echo '<tr><th>What to delete</th><td>';
    // One click: everything except branches, logins and items
    echo '<p style="margin:0 0 10px"><label><input type="checkbox" id="dist_reset_all" onclick="document.querySelectorAll(\'input[name=&quot;groups[]&quot;]\').forEach(function(c){c.checked=this.checked}.bind(this))"> '
        . '<strong>Select everything</strong> <span class="description">(keeps only branches, branch admin / order booker logins, categories and items)</span></label></p>';
    foreach ($groups as $k => $g) {
        $checked = in_array($k, ['orders', 'payments'], true) ? ' checked' : '';
        printf('<label style="display:block;margin-bottom:8px"><input type="checkbox" name="groups[]" value="%s"%s> <strong>%s</strong> — <span class="description">%s</span></label>',
            esc_attr($k), $checked, esc_html($g[0]), esc_html($g[1]));
    }
    echo '</td></tr>';
    echo '<tr><th><label for="dist_reset_confirm">Type DELETE to confirm</label></th><td><input type="text" id="dist_reset_confirm" name="confirm" autocomplete="off" required></td></tr></table>';
    submit_button('Delete selected data', 'delete');
    echo '</form></div>';
}

add_action('admin_post_dist_reset', 'dist_reset_handle');
function dist_reset_handle() {
    if (!current_user_can('manage_options')) wp_die('Not allowed.');
    check_admin_referer('dist_reset');
    $back = admin_url('users.php?page=dist-reset');

    if (trim(wp_unslash($_POST['confirm'] ?? '')) !== 'DELETE') {
        wp_safe_redirect(add_query_arg('dist_reset_error', rawurlencode('Type DELETE (in capitals) to confirm.'), $back)); exit;
    }
    $raw = sanitize_text_field(wp_unslash($_POST['company_id'] ?? ''));
    $company_id = $raw === 'all' ? 0 : intval($raw);
    if ($raw !== 'all') {
        $u = $company_id ? get_userdata($company_id) : null;
        if (!$u || !in_array('distributor_superadmin', (array) $u->roles, true)) {
            wp_safe_redirect(add_query_arg('dist_reset_error', rawurlencode('Choose a company.'), $back)); exit;
        }
    }
    $sel = array_intersect(array_map('sanitize_key', (array) ($_POST['groups'] ?? [])), array_keys(dist_reset_groups()));
    if (!$sel) {
        wp_safe_redirect(add_query_arg('dist_reset_error', rawurlencode('Tick at least one thing to delete.'), $back)); exit;
    }

    $done = dist_reset_run($company_id, $sel);
    $who = $company_id ? dist_company_name($company_id) : 'all companies';
    $msg = '<strong>Done for ' . esc_html($who) . ':</strong> ' . implode(' · ', array_map('esc_html', $done));
    set_transient('dist_reset_msg_' . get_current_user_id(), $msg, 300);
    wp_safe_redirect(add_query_arg('dist_reset_done', 1, $back)); exit;
}

function dist_reset_run($company_id, array $sel) {
    global $wpdb;
    $has = function ($k) use ($sel) { return in_array($k, $sel, true); };
    $w = function ($alias = '') use ($wpdb, $company_id) {
        return $company_id ? $wpdb->prepare("{$alias}company_id = %d", $company_id) : '1=1';
    };
    $T = function ($t) { return dist_t($t); };
    $done = [];

    // Undo the stock effect of the given move types (skipped when stock is wiped anyway)
    $reverse_stock = function (array $types) use ($wpdb, $w, $T, $has) {
        $in = "'" . implode("','", array_map('esc_sql', $types)) . "'";
        if (!$has('stock')) {
            $wpdb->query("UPDATE {$T('stock')} s JOIN (
                    SELECT branch_id, item_id, SUM(qty) q FROM {$T('stock_moves')}
                    WHERE {$w()} AND type IN ($in) GROUP BY branch_id, item_id
                ) m ON m.branch_id = s.branch_id AND m.item_id = s.item_id
                SET s.qty = s.qty - m.q, s.updated_at = '" . esc_sql(dist_now()) . "'");
        }
        $wpdb->query("DELETE FROM {$T('stock_moves')} WHERE {$w()} AND type IN ($in)");
    };

    if ($has('orders')) {
        $reverse_stock(['order', 'order_cancel']);
        $wpdb->query("DELETE oi FROM {$T('order_items')} oi JOIN {$T('orders')} o ON o.id = oi.order_id WHERE {$w('o.')}");
        $n = $wpdb->query("DELETE FROM {$T('orders')} WHERE {$w()}");
        $done[] = (int) $n . ' orders';
    }
    if ($has('payments')) {
        $n = $wpdb->query("DELETE FROM {$T('payments')} WHERE {$w()}");
        $done[] = (int) $n . ' shop payments';
    }
    if ($has('expenses')) {
        $n = $wpdb->query("DELETE FROM {$T('expenses')} WHERE {$w()}");
        $done[] = (int) $n . ' expenses';
    }
    if ($has('purchases')) {
        $reverse_stock(['purchase', 'purchase_void']);
        foreach ($wpdb->get_col("SELECT receipt_id FROM {$T('vendor_payments')} WHERE {$w()} AND receipt_id > 0") as $rid) {
            dist_delete_receipt((int) $rid);
        }
        $vp = $wpdb->query("DELETE FROM {$T('vendor_payments')} WHERE {$w()}");
        $wpdb->query("DELETE pi FROM {$T('purchase_items')} pi JOIN {$T('purchases')} p ON p.id = pi.purchase_id WHERE {$w('p.')}");
        $n = $wpdb->query("DELETE FROM {$T('purchases')} WHERE {$w()}");
        $done[] = (int) $n . ' purchases, ' . (int) $vp . ' vendor payments';
    }
    if ($has('damages')) {
        $reverse_stock(['damage', 'damage_return']);
        $c = $wpdb->query("DELETE FROM {$T('damage_claims')} WHERE {$w()}");
        $n = $wpdb->query("DELETE FROM {$T('damages')} WHERE {$w()}");
        $done[] = (int) $n . ' damaged stock entries, ' . (int) $c . ' damage outs';
    }
    if ($has('stock')) {
        $wpdb->query("DELETE FROM {$T('stock_moves')} WHERE {$w()}");
        $n = $wpdb->query("DELETE FROM {$T('stock')} WHERE {$w()}");
        $done[] = 'stock reset to 0 (' . (int) $n . ' stock rows cleared)';
    }
    if ($has('attendance')) {
        $n = $wpdb->query("DELETE FROM {$T('attendance')} WHERE {$w()}");
        $done[] = (int) $n . ' attendance records';
    }
    if ($has('routes')) {
        $wpdb->query("DELETE rs FROM {$T('route_stops')} rs JOIN {$T('routes')} r ON r.id = rs.route_id WHERE {$w('r.')}");
        $n = $wpdb->query("DELETE FROM {$T('routes')} WHERE {$w()}");
        $done[] = (int) $n . ' routes';
    }
    if ($has('shops')) {
        $left = (int) $wpdb->get_var("SELECT COUNT(*) FROM {$T('orders')} WHERE {$w()}")
              + (int) $wpdb->get_var("SELECT COUNT(*) FROM {$T('payments')} WHERE {$w()}")
              + (int) $wpdb->get_var("SELECT COUNT(*) FROM {$T('routes')} WHERE {$w()}")
              + (int) $wpdb->get_var("SELECT COUNT(*) FROM {$T('damages')} WHERE {$w()} AND shop_id > 0");
        if ($left) {
            $done[] = 'shops NOT deleted (orders, payments, routes or damaged stock at shops still exist)';
        } else {
            $n = $wpdb->query("DELETE FROM {$T('shops')} WHERE {$w()}");
            $done[] = (int) $n . ' shops';
        }
    }
    if ($has('vendors')) {
        $left = (int) $wpdb->get_var("SELECT COUNT(*) FROM {$T('purchases')} WHERE {$w()}")
              + (int) $wpdb->get_var("SELECT COUNT(*) FROM {$T('vendor_payments')} WHERE {$w()}")
              + (int) $wpdb->get_var("SELECT COUNT(*) FROM {$T('damage_claims')} WHERE {$w()}");
        if ($left) {
            $done[] = 'vendors NOT deleted (purchases, vendor payments or damage outs still exist)';
        } else {
            $wpdb->query("DELETE FROM {$T('vendor_openings')} WHERE {$w()}");
            $n = $wpdb->query("DELETE FROM {$T('vendors')} WHERE {$w()}");
            $done[] = (int) $n . ' vendors';
        }
    }
    if ($has('assets')) {
        $n = $wpdb->query("DELETE FROM {$T('assets')} WHERE {$w()}");
        $done[] = (int) $n . ' assets';
    }
    return $done;
}
