import "@/App.css";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { AuthProvider } from "@/context/AuthContext";
import { Toaster } from "@/components/ui/sonner";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { Analytics } from "@vercel/analytics/react";

import ClientLayout from "@/components/layout/ClientLayout";
import AdminLayout from "@/components/layout/AdminLayout";
import ProtectedRoute from "@/components/auth/ProtectedRoute";

import Landing from "@/pages/Landing";
import Login from "@/pages/Login";
import ForgotPassword from "@/pages/ForgotPassword";
import ResetPassword from "@/pages/ResetPassword";
import PaymentConfigConfirm from "@/pages/PaymentConfigConfirm";
import SocialReturn from "@/pages/SocialReturn";
import NotFound from "@/pages/NotFound";
import ClientHome from "@/pages/client/ClientHome";
import ClientParcels from "@/pages/client/ClientParcels";
import ClientPackageDetail from "@/pages/client/ClientPackageDetail";
import ClientShipments from "@/pages/client/ClientShipments";
import ClientShipmentNew from "@/pages/client/ClientShipmentNew";
import ClientShipmentDetail from "@/pages/client/ClientShipmentDetail";
import ClientProxy from "@/pages/client/ClientProxy";
import ClientProxyDetail from "@/pages/client/ClientProxyDetail";
import ClientSupport from "@/pages/client/ClientSupport";
import ClientProfile from "@/pages/client/ClientProfile";
import AdminDashboard from "@/pages/admin/AdminDashboard";
import AdminClients from "@/pages/admin/AdminClients";
import AdminParcels from "@/pages/admin/AdminParcels";
import AdminPackageDetail from "@/pages/admin/AdminPackageDetail";
import AdminShipments from "@/pages/admin/AdminShipments";
import AdminShipmentDetail from "@/pages/admin/AdminShipmentDetail";
import AdminProxy from "@/pages/admin/AdminProxy";
import AdminProxyDetail from "@/pages/admin/AdminProxyDetail";
import AdminSupport from "@/pages/admin/AdminSupport";
import AdminSettings from "@/pages/admin/AdminSettings";

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/payment-config/confirm" element={<PaymentConfigConfirm kind="payment" />} />
      <Route path="/admin-access/confirm" element={<PaymentConfigConfirm kind="role" />} />
      <Route path="/auth/social-return" element={<SocialReturn />} />

      <Route element={<ProtectedRoute />}>
        <Route path="/client" element={<ClientLayout />}>
          <Route index element={<ClientHome />} />
          <Route path="parcels" element={<ClientParcels />} />
          <Route path="parcels/:id" element={<ClientPackageDetail />} />
          <Route path="shipments" element={<ClientShipments />} />
          <Route path="shipments/new" element={<ClientShipmentNew />} />
          <Route path="shipments/:id" element={<ClientShipmentDetail />} />
          <Route path="proxy" element={<ClientProxy />} />
          <Route path="proxy/:id" element={<ClientProxyDetail />} />
          <Route path="support" element={<ClientSupport />} />
          <Route path="profile" element={<ClientProfile />} />
        </Route>
      </Route>

      <Route element={<ProtectedRoute requireStaff />}>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<AdminDashboard />} />
          <Route path="clients" element={<AdminClients />} />
          <Route path="parcels" element={<AdminParcels />} />
          <Route path="parcels/:id" element={<AdminPackageDetail />} />
          <Route path="shipments" element={<AdminShipments />} />
          <Route path="shipments/:id" element={<AdminShipmentDetail />} />
          <Route path="proxy" element={<AdminProxy />} />
          <Route path="proxy/:id" element={<AdminProxyDetail />} />
          <Route path="support" element={<AdminSupport />} />
          <Route path="settings" element={<AdminSettings />} />
        </Route>
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

function App() {
  return (
    <ThemeProvider>
      <div className="App">
        <BrowserRouter>
          <AuthProvider>
            <AppRoutes />
            <InstallPrompt />
            <Toaster position="top-center" richColors />
            <Analytics />
          </AuthProvider>
        </BrowserRouter>
      </div>
    </ThemeProvider>
  );
}

export default App;
