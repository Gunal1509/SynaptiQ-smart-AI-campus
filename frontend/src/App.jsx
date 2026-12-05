import { Suspense, lazy, useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute';
import AdminRoute from './components/AdminRoute';

const Login = lazy(() => import('./components/login'));
const Signup = lazy(() => import('./components/signup'));
const Dashboard = lazy(() => import('./components/dashboard'));
const Uploads = lazy(() => import('./components/Uploads'));
const Profiles = lazy(() => import('./components/Profiles'));
const TimeTable = lazy(() => import('./components/TimeTable'));
const Rag = lazy(() => import('./components/Rag'));
const AIAssisstant = lazy(() => import('./components/AIAssisstant'));
const ExamSprint = lazy(() => import('./components/ExamSprint'));
const LeavePortal = lazy(() => import('./components/LeavePortal'));
const AdminPortal = lazy(() => import('./components/AdminPortal'));

const RouteLoader = () => (
  <div className="min-vh-100 d-flex align-items-center justify-content-center bg-light">
    <div className="text-center">
      <div className="spinner-border text-primary mb-2" role="status">
        <span className="visually-hidden">Loading...</span>
      </div>
      <div className="text-muted small">Loading workspace...</div>
    </div>
  </div>
);

function App() {
  const [user, setUser] = useState(null);

  return (
    <Suspense fallback={<RouteLoader />}>
      <Routes>
        {/* Public Routes */}
        <Route path="/" element={<Login setuser={setUser} />} />
        <Route path="/signup" element={<Signup />} />

        {/* Protected Routes (Requires JWT Authentication) */}
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <Dashboard />
            </ProtectedRoute>
          }
        />
        <Route
          path="/uploads"
          element={
            <ProtectedRoute>
              <Uploads />
            </ProtectedRoute>
          }
        />
        <Route
          path="/profiles"
          element={
            <ProtectedRoute>
              <Profiles user={user} />
            </ProtectedRoute>
          }
        />
        <Route
          path="/timetable"
          element={
            <ProtectedRoute>
              <TimeTable />
            </ProtectedRoute>
          }
        />
        <Route
          path="/rag"
          element={
            <ProtectedRoute>
              <Rag />
            </ProtectedRoute>
          }
        />
        <Route
          path="/aiassisstant"
          element={
            <ProtectedRoute>
              <AIAssisstant />
            </ProtectedRoute>
          }
        />
        <Route
          path="/examsprint"
          element={
            <ProtectedRoute>
              <ExamSprint />
            </ProtectedRoute>
          }
        />
        <Route
          path="/leaves"
          element={
            <ProtectedRoute>
              <LeavePortal defaultTab="leaves" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/issues"
          element={
            <ProtectedRoute>
              <LeavePortal defaultTab="issues" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin"
          element={
            <AdminRoute>
              <AdminPortal />
            </AdminRoute>
          }
        />
        <Route
          path="/college"
          element={
            <AdminRoute>
              <AdminPortal />
            </AdminRoute>
          }
        />

        {/* Catch-all route */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export default App;
