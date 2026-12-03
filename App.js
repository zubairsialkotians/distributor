import React, { useEffect, useRef } from 'react';
import { View, ActivityIndicator, Platform } from 'react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import Toast from 'react-native-toast-message';

import { AuthProvider, useAuth } from './components/AuthContext';
import DismissKeyboard from './components/DismissKeyboard';
import { colors } from './theme';

import LoginScreen from './screens/LoginScreen';
import DashboardScreen from './screens/DashboardScreen';
import BranchesScreen from './screens/BranchesScreen';
import BranchFormScreen from './screens/BranchFormScreen';
import SuppliersScreen from './screens/SuppliersScreen';
import SupplierFormScreen from './screens/SupplierFormScreen';
import CategoriesScreen from './screens/CategoriesScreen';
import ItemsScreen from './screens/ItemsScreen';
import ItemFormScreen from './screens/ItemFormScreen';
import StockScreen from './screens/StockScreen';
import StockMovesScreen from './screens/StockMovesScreen';
import ShopsScreen from './screens/ShopsScreen';
import ShopFormScreen from './screens/ShopFormScreen';
import ShopLedgerScreen from './screens/ShopLedgerScreen';
import CreditsScreen from './screens/CreditsScreen';
import OrdersScreen from './screens/OrdersScreen';
import OrderDetailScreen from './screens/OrderDetailScreen';
import OrderFormScreen from './screens/OrderFormScreen';
import PaymentsScreen from './screens/PaymentsScreen';
import PaymentFormScreen from './screens/PaymentFormScreen';
import ExpensesScreen from './screens/ExpensesScreen';
import ExpenseFormScreen from './screens/ExpenseFormScreen';
import AssetsScreen from './screens/AssetsScreen';
import AssetFormScreen from './screens/AssetFormScreen';
import ReportsScreen from './screens/ReportsScreen';
import AccountScreen from './screens/AccountScreen';
import OrderSheetScreen from './screens/OrderSheetScreen';
import OrderSheetPreviewScreen from './screens/OrderSheetPreviewScreen';
import BillScreen from './screens/BillScreen';
import CompanyScreen from './screens/CompanyScreen';
import PurchasesScreen from './screens/PurchasesScreen';
import PurchaseFormScreen from './screens/PurchaseFormScreen';
import PurchaseDetailScreen from './screens/PurchaseDetailScreen';
import VendorsScreen from './screens/VendorsScreen';
import VendorFormScreen from './screens/VendorFormScreen';
import VendorLedgerScreen from './screens/VendorLedgerScreen';
import VendorPaymentFormScreen from './screens/VendorPaymentFormScreen';
import RoutesScreen from './screens/RoutesScreen';
import RouteDetailScreen from './screens/RouteDetailScreen';
import RouteFormScreen from './screens/RouteFormScreen';
import OpeningBalanceScreen from './screens/OpeningBalanceScreen';
import ExpensesPreviewScreen from './screens/ExpensesPreviewScreen';
import VendorOpeningBalanceScreen from './screens/VendorOpeningBalanceScreen';
import VendorStatementPreviewScreen from './screens/VendorStatementPreviewScreen';
import ShopsPreviewScreen from './screens/ShopsPreviewScreen';
import DamagesScreen from './screens/DamagesScreen';
import DamageFormScreen from './screens/DamageFormScreen';
import DamageOutFormScreen from './screens/DamageOutFormScreen';
import DamagesPreviewScreen from './screens/DamagesPreviewScreen';
import AttendanceScreen from './screens/AttendanceScreen';
import AttendancePreviewScreen from './screens/AttendancePreviewScreen';

const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef();

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

// Server pushes carry { screen, params } (OrderDetail {id}, ShopLedger {id})
function openFromNotification(response) {
  const data = response?.notification?.request?.content?.data;
  if (data?.screen && navigationRef.isReady()) {
    navigationRef.navigate(data.screen, data.params || {});
  }
}

function NotificationListeners() {
  const { session } = useAuth();
  const handledLaunch = useRef(false);
  useEffect(() => {
    if (Platform.OS === 'web' || !session) return;
    const tapped = Notifications.addNotificationResponseReceivedListener(openFromNotification);
    if (!handledLaunch.current) {
      handledLaunch.current = true;
      Notifications.getLastNotificationResponseAsync()
        .then((r) => r && setTimeout(() => openFromNotification(r), 500))
        .catch(() => {});
    }
    return () => tapped.remove();
  }, [session]);
  return null;
}

// Screens each role may open; the server enforces the same rules
const ROUTES = {
  common: {
    Dashboard: DashboardScreen,
    Orders: OrdersScreen,
    OrderDetail: OrderDetailScreen,
    OrderForm: OrderFormScreen,
    Shops: ShopsScreen,
    ShopForm: ShopFormScreen,
    ShopLedger: ShopLedgerScreen,
    Credits: CreditsScreen,
    Payments: PaymentsScreen,
    PaymentForm: PaymentFormScreen,
    OrderSheet: OrderSheetScreen,
    OrderSheetPreview: OrderSheetPreviewScreen,
    Bill: BillScreen,
    Items: ItemsScreen,
    Reports: ReportsScreen,
    Account: AccountScreen,
    Attendance: AttendanceScreen,
    AttendancePreview: AttendancePreviewScreen,
    Routes: RoutesScreen,
    RouteDetail: RouteDetailScreen,
    RouteForm: RouteFormScreen,
  },
  admin: {
    Expenses: ExpensesScreen,
    ExpenseForm: ExpenseFormScreen,
    ExpensesPreview: ExpensesPreviewScreen,
    Suppliers: SuppliersScreen,
    SupplierForm: SupplierFormScreen,
    Categories: CategoriesScreen,
    ItemForm: ItemFormScreen,
    Stock: StockScreen,
    StockMoves: StockMovesScreen,
    Damages: DamagesScreen,
    DamageForm: DamageFormScreen,
    DamageOutForm: DamageOutFormScreen,
    DamagesPreview: DamagesPreviewScreen,
    Assets: AssetsScreen,
    AssetForm: AssetFormScreen,
    Purchases: PurchasesScreen,
    PurchaseForm: PurchaseFormScreen,
    PurchaseDetail: PurchaseDetailScreen,
    Vendors: VendorsScreen,
    VendorForm: VendorFormScreen,
    VendorLedger: VendorLedgerScreen,
    VendorStatementPreview: VendorStatementPreviewScreen,
    ShopsPreview: ShopsPreviewScreen,
    VendorPaymentForm: VendorPaymentFormScreen,
  },
  super: {
    Branches: BranchesScreen,
    BranchForm: BranchFormScreen,
    Company: CompanyScreen,
    OpeningBalance: OpeningBalanceScreen,
    VendorOpeningBalance: VendorOpeningBalanceScreen,
  },
};

function Routes() {
  const { session, ready, isAdmin, isSuper } = useAuth();

  if (!ready) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  const screens = session ? {
    ...ROUTES.common,
    ...(isAdmin ? ROUTES.admin : {}),
    ...(isSuper ? ROUTES.super : {}),
  } : { Login: LoginScreen };

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      {Object.entries(screens).map(([name, component]) => (
        <Stack.Screen key={name} name={name} component={component} />
      ))}
    </Stack.Navigator>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <DismissKeyboard>
        <AuthProvider>
          <NavigationContainer ref={navigationRef}>
            <StatusBar style="dark" />
            <NotificationListeners />
            <Routes />
          </NavigationContainer>
          <Toast />
        </AuthProvider>
      </DismissKeyboard>
    </SafeAreaProvider>
  );
}
