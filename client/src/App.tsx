import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useAuth } from "./lib/auth";
import AppLayout from "./components/layout/AppLayout";

// Route-level code splitting keeps the initial bundle lean.
/** lazy() that retries a failed chunk download (transient 502s on shared hosting). */
function lazyRetry<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        const mod = await load();
        try {
          sessionStorage.removeItem("chunk-reload");
        } catch {
          /* storage unavailable */
        }
        return mod;
      } catch (err) {
        if (attempt >= 3) {
          // Older browsers cache a failed module fetch: reload the page once.
          try {
            if (!sessionStorage.getItem("chunk-reload")) {
              sessionStorage.setItem("chunk-reload", "1");
              window.location.reload();
              return await new Promise<never>(() => {});
            }
          } catch {
            /* storage unavailable */
          }
          throw err;
        }
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
  });
}

const LoginPage = lazyRetry(() => import("./features/auth/LoginPage"));
const ForgotPasswordPage = lazyRetry(() => import("./features/auth/ForgotPasswordPage"));
const DashboardPage = lazyRetry(() => import("./features/dashboard/DashboardPage"));
const LeadsPage = lazyRetry(() => import("./features/leads/LeadsPage"));
const LeadsTablePage = lazyRetry(() => import("./features/leads/LeadsTablePage"));
const LeadDetailPage = lazyRetry(() => import("./features/leads/LeadDetailPage"));
const PropertiesPage = lazyRetry(() => import("./features/properties/PropertiesPage"));
const SiteVisitsPage = lazyRetry(() => import("./features/site-visits/SiteVisitsPage"));
const PipelinePage = lazyRetry(() => import("./features/pipeline/PipelinePage"));
const CustomersPage = lazyRetry(() => import("./features/customers/CustomersPage"));
const TasksPage = lazyRetry(() => import("./features/tasks/TasksPage"));
const ExpensesPage = lazyRetry(() => import("./features/expenses/ExpensesPage"));
const BrokersPage = lazyRetry(() => import("./features/brokers/BrokersPage"));
const AttendancePage = lazyRetry(() => import("./features/attendance/AttendancePage"));
const TeamPage = lazyRetry(() => import("./features/team/TeamPage"));
const TeamMemberPage = lazyRetry(() => import("./features/team/TeamMemberPage"));
const ReportsPage = lazyRetry(() => import("./features/reports/ReportsPage"));
const IntegrationsPage = lazyRetry(() => import("./features/integrations/IntegrationsPage"));
const SettingsPage = lazyRetry(() => import("./features/settings/SettingsPage"));
const ProfilePage = lazyRetry(() => import("./features/profile/ProfilePage"));
const NotFoundPage = lazyRetry(() => import("./features/shared/NotFoundPage"));

function FullPageSpinner() {
  return (
    <div className="flex min-h-screen items-center justify-center" role="status" aria-label="Loading">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageSpinner />;
  if (!user) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          <Route path="/" element={<DashboardPage />} />
          <Route path="/leads" element={<LeadsPage />} />
          <Route path="/leads/table" element={<LeadsTablePage />} />
          <Route path="/leads/:id" element={<LeadDetailPage />} />
          <Route path="/properties" element={<PropertiesPage />} />
          <Route path="/site-visits" element={<SiteVisitsPage />} />
          <Route path="/pipeline" element={<PipelinePage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/attendance" element={<AttendancePage />} />
          <Route path="/expenses" element={<ExpensesPage />} />
          <Route path="/brokers" element={<BrokersPage />} />
          <Route path="/team" element={<TeamPage />} />
          <Route path="/team/:id" element={<TeamMemberPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/notifications" element={<Navigate to="/" replace />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
