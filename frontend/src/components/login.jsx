import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { nodeApi, authService } from '../services/api';

function Login({ setuser }) {
  const navigate = useNavigate();
  const [loginMode, setLoginMode] = useState('college_student'); // 'college_student' | 'public' | 'college'
  const [studentMethod, setStudentMethod] = useState('email'); // 'email' | 'roll'
  const [collegeName, setCollegeName] = useState('');
  const [colleges, setColleges] = useState([]);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let cancelled = false;
    nodeApi.get('/colleges')
      .then((res) => {
        if (!cancelled && Array.isArray(res.data)) {
          setColleges(res.data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const portalType = loginMode === 'college' ? 'college' : 'student';

  const handleModeSwitch = (nextMode) => {
    setLoginMode(nextMode);
    setErrorMsg('');
    setIdentifier('');
    setPassword('');
    if (nextMode !== 'college_student') {
      setCollegeName('');
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (loginMode === 'college_student' && !collegeName.trim()) {
      setErrorMsg('Please enter your College Name to sign in as a College Student.');
      return;
    }

    if (!identifier.trim() || !password) {
      setErrorMsg(
        loginMode === 'college'
          ? 'Please enter your College Management email and password.'
          : loginMode === 'public'
          ? 'Please enter your email and password.'
          : studentMethod === 'roll'
          ? 'Please enter your Roll Number and password.'
          : 'Please enter both email and password.'
      );
      return;
    }

    setLoading(true);
    try {
      const payload = {
        identifier: identifier.trim(),
        password,
        portalType,
      };
      if (portalType === 'student') {
        payload.user_type = loginMode;
        if (loginMode === 'college_student') {
          payload.college_name = collegeName.trim();
        }
      }

      const response = await nodeApi.post('/login', payload);

      if (response.data && response.data.token) {
        const userObj = response.data.user || { email: identifier.trim() };
        authService.setSession(response.data.token, userObj.email, userObj);

        if (setuser) {
          setuser(userObj);
        }

        if (portalType === 'college' || ['admin', 'college'].includes(userObj.role)) {
          navigate(portalType === 'college' ? '/admin' : '/dashboard');
        } else if (userObj.must_change_password) {
          navigate('/profiles?setup=1');
        } else {
          navigate('/dashboard');
        }
      }
    } catch (error) {
      if (error.response?.data?.message) {
        setErrorMsg(error.response.data.message);
      } else {
        setErrorMsg('Unable to connect to authentication server. Please check your network.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="container-fluid p-0 min-vh-100 d-flex bg-light">
      <div className="row g-0 w-100 flex-grow-1">
        {/* Left Branding Showcase */}
        <div
          className="col-lg-6 d-none d-lg-flex flex-column justify-content-between p-5 text-white position-relative"
          style={{
            backgroundColor: '#0f172a',
            backgroundImage: 'radial-gradient(circle at 20% 20%, #1e293b 0%, #0f172a 100%)',
          }}
        >
          {/* Brand header */}
          <div className="d-flex align-items-center gap-3">
            <div
              className="bg-primary text-white rounded-3 d-flex align-items-center justify-content-center shadow-sm"
              style={{ width: '42px', height: '42px', backgroundColor: '#2563eb' }}
            >
              <i className="bi bi-mortarboard-fill fs-5"></i>
            </div>
            <div>
              <h4 className="fw-bold mb-0 tracking-tight">Synaptic<span className="text-primary">Q</span></h4>
              <small className="text-secondary tracking-widest text-uppercase" style={{ fontSize: '0.7rem' }}>Campus Copilot</small>
            </div>
          </div>

          {/* Hero Content */}
          <div className="my-auto py-5" style={{ maxWidth: '480px' }}>
            <span className="badge bg-primary-subtle text-primary border border-primary-subtle rounded-pill px-3 py-2 mb-3">
              <i className={`bi ${loginMode === 'college' ? 'bi-building-lock' : loginMode === 'public' ? 'bi-globe' : 'bi-stars'} me-1`}></i>
              {loginMode === 'college'
                ? 'College Management Portal'
                : loginMode === 'public'
                ? 'Public Learner Access'
                : 'Academic Workspace 2026'}
            </span>
            <h1 className="display-6 fw-bold mb-3 tracking-tight text-white">
              {loginMode === 'college'
                ? 'Centralized governance for campus operations.'
                : loginMode === 'public'
                ? 'Open learning workspace for every independent learner.'
                : 'The intelligent portal for campus life and academic success.'}
            </h1>
            <p className="text-secondary fs-6 leading-relaxed mb-4">
              {loginMode === 'college'
                ? 'Manage student accounts and logins, resolve campus issues, review student leave requests, and publish campus-wide announcements from one console.'
                : loginMode === 'public'
                ? 'Sign in as a public user to study with AI Copilot, upload notes for RAG Q&A, take practice quizzes, and maintain your learning profile.'
                : 'Sign in with your college name and campus email or university roll number to access lecture RAG, AI exam readiness, leave requests, and personalized recommendations.'}
            </p>

            <div className="d-flex flex-column gap-2">
              <div className="d-flex align-items-center gap-3 text-light small p-2 px-3 rounded-3 bg-white bg-opacity-10 border border-white border-opacity-10">
                <i className="bi bi-check-circle-fill text-primary"></i>
                <span>College Student sign-in with College Name + Email or Roll Number</span>
              </div>
              <div className="d-flex align-items-center gap-3 text-light small p-2 px-3 rounded-3 bg-white bg-opacity-10 border border-white border-opacity-10">
                <i className="bi bi-check-circle-fill text-primary"></i>
                <span>Public User access to learn, upload notes, and maintain your profile</span>
              </div>
              <div className="d-flex align-items-center gap-3 text-light small p-2 px-3 rounded-3 bg-white bg-opacity-10 border border-white border-opacity-10">
                <i className="bi bi-check-circle-fill text-primary"></i>
                <span>RAG syllabus assistant, AI copilot & exam diagnostics</span>
              </div>
            </div>
          </div>

          {/* Footer note */}
          <div className="text-secondary small">
            &copy; {new Date().getFullYear()} SynapticQ CampusCopilot. Enterprise Academic Edition.
          </div>
        </div>

        {/* Right Form Column */}
        <div className="col-lg-6 d-flex align-items-center justify-content-center p-4 p-md-5">
          <div className="w-100 card border rounded-4 bg-white p-4 p-sm-5 shadow-sm fade-slide-up" style={{ maxWidth: '460px' }}>
            {/* Mobile Header */}
            <div className="d-flex align-items-center gap-2 mb-4 d-lg-none">
              <div
                className="bg-primary text-white rounded-3 d-flex align-items-center justify-content-center shadow-xs"
                style={{ width: '36px', height: '36px' }}
              >
                <i className="bi bi-mortarboard-fill"></i>
              </div>
              <h5 className="fw-bold mb-0 tracking-tight">Synaptic<span className="text-primary">Q</span></h5>
            </div>

            {/* Portal Mode Switcher: College Student vs Public User vs College Portal */}
            <div className="p-1 bg-light border rounded-3 mb-4">
              <div className="nav nav-pills nav-fill gap-1">
                <button
                  type="button"
                  className={`nav-link py-2 px-2 small fw-semibold d-flex align-items-center justify-content-center gap-1 ${
                    loginMode === 'college_student' ? 'active bg-primary text-white shadow-sm' : 'text-secondary'
                  }`}
                  onClick={() => handleModeSwitch('college_student')}
                >
                  <i className="bi bi-mortarboard"></i>
                  <span>College Student</span>
                </button>
                <button
                  type="button"
                  className={`nav-link py-2 px-2 small fw-semibold d-flex align-items-center justify-content-center gap-1 ${
                    loginMode === 'public' ? 'active bg-primary text-white shadow-sm' : 'text-secondary'
                  }`}
                  onClick={() => handleModeSwitch('public')}
                >
                  <i className="bi bi-globe"></i>
                  <span>Public User</span>
                </button>
                <button
                  type="button"
                  className={`nav-link py-2 px-2 small fw-semibold d-flex align-items-center justify-content-center gap-1 ${
                    loginMode === 'college' ? 'active bg-primary text-white shadow-sm' : 'text-secondary'
                  }`}
                  onClick={() => handleModeSwitch('college')}
                >
                  <i className="bi bi-building-lock"></i>
                  <span>Admin</span>
                </button>
              </div>
            </div>

            <div className="mb-3">
              <h2 className="fw-bold text-dark mb-1">
                {loginMode === 'college'
                  ? 'College Management Sign In'
                  : loginMode === 'public'
                  ? 'Public User Sign In'
                  : 'College Student Sign In'}
              </h2>
              <p className="text-muted small mb-0">
                {loginMode === 'college'
                  ? 'Authorized administrators & college staff access to manage issues, users, leaves, and announcements'
                  : loginMode === 'public'
                  ? 'Sign in as a public learner to study and maintain your profile'
                  : 'Log in with your college name and campus email or roll number'}
              </p>
            </div>

            {/* Student Method Switcher: Email vs Roll Number */}
            {loginMode === 'college_student' && (
              <div className="d-flex gap-2 mb-3">
                <button
                  type="button"
                  className={`btn btn-sm flex-grow-1 rounded-3 ${
                    studentMethod === 'email' ? 'btn-primary' : 'btn-light border text-secondary'
                  }`}
                  onClick={() => {
                    setStudentMethod('email');
                    setIdentifier('');
                    setErrorMsg('');
                  }}
                >
                  <i className="bi bi-envelope me-1"></i>
                  Campus Email
                </button>
                <button
                  type="button"
                  className={`btn btn-sm flex-grow-1 rounded-3 ${
                    studentMethod === 'roll' ? 'btn-primary' : 'btn-light border text-secondary'
                  }`}
                  onClick={() => {
                    setStudentMethod('roll');
                    setIdentifier('');
                    setErrorMsg('');
                  }}
                >
                  <i className="bi bi-person-vcard me-1"></i>
                  Roll Number
                </button>
              </div>
            )}

            {errorMsg && (
              <div className="alert alert-danger d-flex align-items-center gap-2 py-2 px-3 rounded-3 small mb-3" role="alert">
                <i className="bi bi-exclamation-triangle-fill"></i>
                <div>{errorMsg}</div>
              </div>
            )}

            <form onSubmit={handleLogin}>
              {loginMode === 'college_student' && (
                <div className="mb-3">
                  <label className="form-label text-dark fw-medium small">College Name</label>
                  <div className="input-group">
                    <span className="input-group-text bg-white border-end-0 text-muted">
                      <i className="bi bi-building"></i>
                    </span>
                    <input
                      type="text"
                      className="form-control border-start-0 ps-0"
                      list="loginCollegesList"
                      placeholder="e.g. PSG College of Technology"
                      value={collegeName}
                      onChange={(e) => setCollegeName(e.target.value)}
                      required
                    />
                    <datalist id="loginCollegesList">
                      {colleges.map((c) => (
                        <option key={c.college_name} value={c.college_name} />
                      ))}
                    </datalist>
                  </div>
                </div>
              )}

              <div className="mb-3">
                <label className="form-label text-dark fw-medium small">
                  {loginMode === 'college'
                    ? 'College Staff / Admin Email'
                    : loginMode === 'public'
                    ? 'Email Address'
                    : studentMethod === 'roll'
                    ? 'University Roll Number'
                    : 'Campus Email Address'}
                </label>
                <div className="input-group">
                  <span className="input-group-text bg-white border-end-0 text-muted">
                    <i className={`bi ${studentMethod === 'roll' && loginMode === 'college_student' ? 'bi-person-vcard' : 'bi-envelope'}`}></i>
                  </span>
                  <input
                    type={studentMethod === 'roll' && loginMode === 'college_student' ? 'text' : 'email'}
                    className="form-control border-start-0 ps-0"
                    placeholder={
                      loginMode === 'college'
                        ? 'admin@synaptiq.edu'
                        : loginMode === 'public'
                        ? 'learner@example.com'
                        : studentMethod === 'roll'
                        ? 'e.g. 717822P101'
                        : 'student@campus.edu'
                    }
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="mb-4">
                <div className="d-flex justify-content-between align-items-center mb-1">
                  <label className="form-label text-dark fw-medium small mb-0">Password</label>
                </div>
                <div className="input-group">
                  <span className="input-group-text bg-white border-end-0 text-muted">
                    <i className="bi bi-lock"></i>
                  </span>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="form-control border-start-0 border-end-0 ps-0"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="input-group-text bg-white border-start-0 text-muted"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    tabIndex={-1}
                  >
                    <i className={`bi ${showPassword ? 'bi-eye-slash' : 'bi-eye'}`}></i>
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className="btn btn-primary w-100 py-2 fw-semibold d-flex align-items-center justify-content-center gap-2 shadow-sm"
                disabled={loading}
              >
                {loading ? (
                  <>
                    <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                    <span>Signing in...</span>
                  </>
                ) : (
                  <>
                    <span>{portalType === 'college' ? 'Enter College Portal' : 'Sign In'}</span>
                    <i className="bi bi-arrow-right"></i>
                  </>
                )}
              </button>
            </form>

            {portalType === 'student' && (
              <div className="mt-4 pt-3 border-top text-center">
                <span className="text-muted small">Don&apos;t have an account yet? </span>
                <Link to="/signup" className="small text-primary fw-semibold text-decoration-none">
                  Create Account
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default Login;
