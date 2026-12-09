import { useState, useEffect } from 'react';
import Layout from './Layout';
import { nodeApi, authService } from '../services/api';

const Profiles = () => {
  const email = authService.getEmail();
  const currentUser = authService.getUser();
  const [userType, setUserType] = useState(currentUser?.user_type || 'college_student');
  const [collegeName, setCollegeName] = useState(currentUser?.college_name || '');
  const [colleges, setColleges] = useState([]);
  const [studentName, setStudentName] = useState(currentUser?.name || '');
  const [regNo, setRegNo] = useState(currentUser?.roll_no || '');
  const [initialRegNo, setInitialRegNo] = useState(currentUser?.roll_no || '');
  const [mustChangePassword, setMustChangePassword] = useState(Boolean(currentUser?.must_change_password));
  const [department, setDepartment] = useState('');
  const [year, setYear] = useState('');
  const [phone, setPhone] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoPreview, setPhotoPreview] = useState('');
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(() => Boolean(email));
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });

  // Password Update Form State
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwLoading, setPwLoading] = useState(false);
  const [pwStatus, setPwStatus] = useState({ type: '', text: '' });

  const isRollLocked = Boolean(initialRegNo && userType === 'college_student');

  useEffect(() => {
    let cancelled = false;
    nodeApi.get('/colleges')
      .then((res) => {
        if (!cancelled && Array.isArray(res.data)) {
          setColleges(res.data);
        }
      })
      .catch(() => {});
    if (email) {
      const cachedUser = authService.getUser();
      nodeApi.get(`/profile/${email}`)
        .then((res) => {
          if (cancelled || !res.data) return;
          setUserType(res.data.user_type || cachedUser?.user_type || 'college_student');
          setCollegeName(res.data.college_name || cachedUser?.college_name || '');
          setStudentName(res.data.student_name || cachedUser?.name || '');
          const loadedRoll = res.data.reg_no || cachedUser?.roll_no || '';
          setRegNo(loadedRoll);
          setInitialRegNo(loadedRoll);
          if (res.data.must_change_password !== undefined) {
            setMustChangePassword(Boolean(res.data.must_change_password));
          }
          setDepartment(res.data.department || '');
          setYear(res.data.year || '');
          setPhone(res.data.phone || '');
          if (res.data.profile_photo) {
            setPhotoUrl(res.data.profile_photo);
            setPhotoPreview(res.data.profile_photo);
          }
        })
        .catch((err) => {
          console.error('Failed to load profile', err);
        })
        .finally(() => {
          if (!cancelled) setFetching(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [email]);

  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setPhotoProcessing(true);
    setStatusMessage({ type: '', text: '' });

    const reader = new FileReader();
    reader.onerror = () => {
      setPhotoProcessing(false);
      setStatusMessage({ type: 'danger', text: 'Failed to read selected image file.' });
    };
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => {
        setPhotoProcessing(false);
        setStatusMessage({
          type: 'danger',
          text: 'Unsupported image format. Please choose a JPG, PNG, or WEBP photo.',
        });
      };
      img.onload = () => {
        // Resize large images to maximum 512px while maintaining aspect ratio
        const maxDim = 512;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const optimizedDataUrl = canvas.toDataURL('image/jpeg', 0.82);
        setPhotoPreview(optimizedDataUrl);
        setPhotoUrl(optimizedDataUrl);
        setPhotoProcessing(false);
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setLoading(true);
    setStatusMessage({ type: '', text: '' });

    if (userType === 'college_student' && !collegeName.trim()) {
      setStatusMessage({ type: 'danger', text: 'College Name is required for College Student profiles.' });
      setLoading(false);
      return;
    }

    try {
      await nodeApi.post('/profile', {
        email,
        user_type: userType,
        college_name: collegeName.trim(),
        student_name: studentName.trim(),
        reg_no: regNo.trim(),
        department,
        year,
        phone,
        profile_photo: photoUrl,
      });

      const existingSessionUser = authService.getUser() || {};
      const activeToken = authService.getToken();
      if (activeToken) {
        authService.setSession(activeToken, email, {
          ...existingSessionUser,
          name: studentName.trim() || existingSessionUser.name,
          roll_no: regNo.trim().toUpperCase(),
          user_type: userType,
          college_name: collegeName.trim() || null,
        });
      }

      setStatusMessage({
        type: 'success',
        text: userType === 'public'
          ? 'Public learner profile updated successfully.'
          : 'Profile records saved successfully under campus database.',
      });
    } catch (err) {
      console.error(err);
      let errorText = 'Failed to update profile. Please ensure you are authenticated.';
      if (err.response?.status === 413) {
        errorText = 'Avatar image payload is too large. Please select a smaller photo.';
      } else if (err.response?.data?.message) {
        errorText = err.response.data.message;
      }
      setStatusMessage({
        type: 'danger',
        text: errorText,
      });
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    setPwStatus({ type: '', text: '' });

    if (!currentPassword || !newPassword || !confirmNewPassword) {
      setPwStatus({ type: 'danger', text: 'Please fill in current, new, and confirmation passwords.' });
      return;
    }
    if (newPassword.length < 6) {
      setPwStatus({ type: 'danger', text: 'New password must be at least 6 characters long.' });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwStatus({ type: 'danger', text: 'New password and confirmation do not match.' });
      return;
    }

    setPwLoading(true);
    try {
      const res = await nodeApi.post('/change-password', {
        current_password: currentPassword,
        new_password: newPassword,
      });
      if (res.data?.token && res.data?.user) {
        authService.setSession(res.data.token, res.data.user.email, res.data.user);
      }
      setMustChangePassword(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPwStatus({
        type: 'success',
        text: res.data?.message || 'Personal password updated successfully!',
      });
    } catch (err) {
      setPwStatus({
        type: 'danger',
        text: err.response?.data?.message || 'Failed to update password. Please verify your current/common password.',
      });
    } finally {
      setPwLoading(false);
    }
  };

  return (
    <Layout>
      <div className="container-fluid p-0">
        <div className="mb-4">
          <h4 className="fw-bold text-dark mb-1">
            {userType === 'public' ? 'Public Learner Profile' : 'Student Profile & Credentials'}
          </h4>
          <p className="text-muted small">
            {userType === 'public'
              ? 'Maintain your personal learner profile, interests, and contact details'
              : 'Manage your college affiliation, academic identity, and contact details'}
          </p>
        </div>

        {mustChangePassword && (
          <div className="alert alert-warning border-warning-subtle rounded-4 p-3 mb-4 shadow-xs" role="alert">
            <div className="fw-bold text-dark mb-1">
              <i className="bi bi-key-fill me-2 text-warning"></i>First-Time Login Setup
            </div>
            <div className="small text-secondary">
              You signed in using your college&apos;s common password. Use the <strong>Change Password</strong> section below to set your personal password, and update any profile details you need (your Mail ID and Roll Number are permanently locked).
            </div>
          </div>
        )}

        {statusMessage.text && (
          <div className={`alert alert-${statusMessage.type} alert-dismissible fade show rounded-3 small mb-4`} role="alert">
            <i className={`bi ${statusMessage.type === 'success' ? 'bi-check-circle-fill' : 'bi-exclamation-triangle-fill'} me-2`}></i>
            {statusMessage.text}
            <button type="button" className="btn-close" onClick={() => setStatusMessage({ type: '', text: '' })}></button>
          </div>
        )}

        <div className="row g-4">
          {/* Left Column: Profile Card */}
          <div className="col-lg-4">
            <div className="card border rounded-4 p-4 bg-white shadow-sm text-center">
              <div className="position-relative d-inline-block mx-auto mb-3">
                <img
                  src={
                    photoPreview ||
                    'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=250'
                  }
                  alt="Student Avatar"
                  className="rounded-circle object-fit-cover border shadow-sm"
                  style={{ width: '120px', height: '120px' }}
                  onError={(e) => {
                    e.target.src = 'https://cdn-icons-png.flaticon.com/512/3135/3135715.png';
                  }}
                />
                <label
                  htmlFor="avatarUploadInput"
                  className="position-absolute bottom-0 end-0 btn btn-primary btn-sm rounded-circle d-flex align-items-center justify-content-center shadow-sm border border-2 border-white"
                  style={{ width: '34px', height: '34px', cursor: 'pointer', padding: 0 }}
                  title="Update Avatar Photo"
                >
                  <i className="bi bi-camera-fill" style={{ fontSize: '0.8rem' }}></i>
                </label>
                <input
                  id="avatarUploadInput"
                  type="file"
                  accept="image/*"
                  className="d-none"
                  onChange={handlePhotoChange}
                />
              </div>

              <h5 className="fw-bold text-dark mb-1">{studentName || (userType === 'public' ? 'Public Learner' : 'Student Name')}</h5>
              <p className="text-muted small mb-2">{email}</p>

              <div className="d-flex justify-content-center flex-wrap gap-2 mb-3">
                <span className={`badge rounded-pill px-3 py-1 border ${
                  userType === 'public'
                    ? 'bg-info-subtle text-info-emphasis border-info-subtle'
                    : 'bg-primary-subtle text-primary border-primary-subtle'
                }`}>
                  <i className={`bi ${userType === 'public' ? 'bi-globe' : 'bi-mortarboard'} me-1`}></i>
                  {userType === 'public' ? 'Public User' : 'College Student'}
                </span>
                {department && (
                  <span className="badge bg-primary-subtle text-primary border border-primary-subtle rounded-pill px-3 py-1">
                    {department}
                  </span>
                )}
                {year && (
                  <span className="badge bg-secondary-subtle text-secondary border rounded-pill px-3 py-1">
                    {year}
                  </span>
                )}
              </div>

              <div className="border-top pt-3 text-start small">
                <div className="d-flex justify-content-between py-2 border-bottom gap-2">
                  <span className="text-muted">College / Org</span>
                  <span className="fw-semibold text-dark text-end">{collegeName || (userType === 'public' ? 'Independent Learner' : '—')}</span>
                </div>
                <div className="d-flex justify-content-between py-2 border-bottom">
                  <span className="text-muted">Register Number</span>
                  <span className="fw-semibold text-dark">{regNo || '—'}</span>
                </div>
                <div className="d-flex justify-content-between py-2 border-bottom">
                  <span className="text-muted">Contact Phone</span>
                  <span className="fw-semibold text-dark">{phone || '—'}</span>
                </div>
                <div className="d-flex justify-content-between align-items-center py-2">
                  <span className="text-muted">Portal Auth</span>
                  <span className="badge bg-success-subtle text-success rounded-pill px-2 py-1">Active JWT</span>
                </div>
              </div>

              <div className="mt-3">
                <label
                  htmlFor="avatarUploadInput"
                  className="btn btn-outline-primary btn-sm w-100 rounded-3 d-flex align-items-center justify-content-center gap-2"
                  style={{ cursor: 'pointer' }}
                >
                  <i className="bi bi-upload"></i>
                  <span>Upload New Avatar</span>
                </label>
              </div>
            </div>
          </div>

          {/* Right Column: Edit Form */}
          <div className="col-lg-8">
            <div className="card border rounded-4 p-4 bg-white shadow-sm">
              <h5 className="fw-bold text-dark mb-3">
                {userType === 'public' ? 'Learner Profile Information' : 'Academic Information'}
              </h5>

              {fetching ? (
                <div className="text-center py-5">
                  <div className="spinner-border text-primary" role="status">
                    <span className="visually-hidden">Loading...</span>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSave}>
                  <div className="row g-3">
                    <div className="col-12">
                      <label className="form-label small fw-semibold text-dark">Account Profile Mode</label>
                      <div className="p-1 bg-light border rounded-3" style={{ maxWidth: '380px' }}>
                        <div className="nav nav-pills nav-fill gap-1">
                          <button
                            type="button"
                            disabled={isRollLocked}
                            className={`nav-link py-1 px-3 small fw-semibold d-flex align-items-center justify-content-center gap-2 ${
                              userType === 'college_student' ? 'active bg-primary text-white shadow-sm' : 'text-secondary'
                            }`}
                            onClick={() => setUserType('college_student')}
                          >
                            <i className="bi bi-mortarboard"></i>
                            <span>College Student</span>
                          </button>
                          <button
                            type="button"
                            disabled={isRollLocked}
                            className={`nav-link py-1 px-3 small fw-semibold d-flex align-items-center justify-content-center gap-2 ${
                              userType === 'public' ? 'active bg-primary text-white shadow-sm' : 'text-secondary'
                            }`}
                            onClick={() => setUserType('public')}
                          >
                            <i className="bi bi-globe"></i>
                            <span>Public User</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="col-md-6">
                      <label className="form-label small fw-semibold text-dark">Full Legal Name</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. Alex Johnson"
                        value={studentName}
                        onChange={(e) => setStudentName(e.target.value)}
                        required
                      />
                    </div>

                    <div className="col-md-6">
                      <label className="form-label small fw-semibold text-dark">
                        {userType === 'public' ? 'College / Organization (Optional)' : 'College Name'}
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        list="profileCollegesList"
                        placeholder={userType === 'public' ? 'Optional (Independent Learner)' : 'e.g. PSG College of Technology'}
                        value={collegeName}
                        onChange={(e) => setCollegeName(e.target.value)}
                        required={userType === 'college_student'}
                      />
                      <datalist id="profileCollegesList">
                        {colleges.map((c) => (
                          <option key={c.college_name} value={c.college_name} />
                        ))}
                      </datalist>
                    </div>

                    <div className="col-md-6">
                      <label className="form-label small fw-semibold text-dark">
                        {isRollLocked
                          ? 'University Register No. (Locked)'
                          : userType === 'public'
                          ? 'Register / Learner ID (Optional)'
                          : 'University Register No.'}
                      </label>
                      <input
                        type="text"
                        className={`form-control ${isRollLocked ? 'bg-light text-muted' : ''}`}
                        placeholder={userType === 'public' ? 'Optional' : 'e.g. 717822P101'}
                        value={regNo}
                        onChange={(e) => setRegNo(e.target.value)}
                        required={userType === 'college_student'}
                        disabled={isRollLocked}
                        readOnly={isRollLocked}
                      />
                    </div>

                    <div className="col-md-6">
                      <label className="form-label small fw-semibold text-dark">
                        {userType === 'public' ? 'Focus Department / Track (Optional)' : 'Department'}
                      </label>
                      <select
                        className="form-select"
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        required={userType === 'college_student'}
                      >
                        <option value="">{userType === 'public' ? 'General / Self-Paced' : 'Select Department'}</option>
                        <option value="CSE">Computer Science & Engineering (CSE)</option>
                        <option value="IT">Information Technology (IT)</option>
                        <option value="ECE">Electronics & Communication (ECE)</option>
                        <option value="EEE">Electrical & Electronics (EEE)</option>
                        <option value="MECH">Mechanical Engineering (MECH)</option>
                      </select>
                    </div>

                    <div className="col-md-6">
                      <label className="form-label small fw-semibold text-dark">
                        {userType === 'public' ? 'Level / Year (Optional)' : 'Academic Year'}
                      </label>
                      <select
                        className="form-select"
                        value={year}
                        onChange={(e) => setYear(e.target.value)}
                        required={userType === 'college_student'}
                      >
                        <option value="">{userType === 'public' ? 'Optional' : 'Select Academic Year'}</option>
                        <option value="1st Year">1st Year (Freshman)</option>
                        <option value="2nd Year">2nd Year (Sophomore)</option>
                        <option value="3rd Year">3rd Year (Junior)</option>
                        <option value="4th Year">4th Year (Senior)</option>
                      </select>
                    </div>

                    <div className="col-md-6">
                      <label className="form-label small fw-semibold text-dark">Campus Email (Locked)</label>
                      <input
                        type="email"
                        className="form-control bg-light text-muted"
                        value={email || ''}
                        disabled
                        readOnly
                      />
                    </div>

                    <div className="col-md-6">
                      <label className="form-label small fw-semibold text-dark">Phone Number</label>
                      <input
                        type="tel"
                        className="form-control"
                        placeholder="+91 98765 43210"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-top d-flex justify-content-end">
                    <button
                      type="submit"
                      className="btn btn-primary d-flex align-items-center gap-2 px-4 shadow-sm"
                      disabled={loading || photoProcessing}
                    >
                      {photoProcessing ? (
                        <>
                          <span className="spinner-border spinner-border-sm" role="status"></span>
                          <span>Processing Photo...</span>
                        </>
                      ) : loading ? (
                        <>
                          <span className="spinner-border spinner-border-sm" role="status"></span>
                          <span>Saving Profile...</span>
                        </>
                      ) : (
                        <>
                          <i className="bi bi-save"></i>
                          <span>Save Changes</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Password Management Card */}
            <div className="card border rounded-4 p-4 bg-white shadow-sm mt-4">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <div>
                  <h5 className="fw-bold text-dark mb-0">
                    <i className="bi bi-shield-lock me-2 text-primary"></i>Account Password
                  </h5>
                  <small className="text-muted">
                    {mustChangePassword
                      ? 'Replace your college common password with a personal password'
                      : 'Update your login password anytime'}
                  </small>
                </div>
                {mustChangePassword && (
                  <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle rounded-pill">
                    Common Password Active
                  </span>
                )}
              </div>

              {pwStatus.text && (
                <div className={`alert alert-${pwStatus.type} rounded-3 small py-2 mb-3`} role="alert">
                  <i className={`bi ${pwStatus.type === 'success' ? 'bi-check-circle-fill' : 'bi-exclamation-triangle-fill'} me-2`}></i>
                  {pwStatus.text}
                </div>
              )}

              <form onSubmit={handlePasswordChange}>
                <div className="row g-3">
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold text-dark">Current / Common Password</label>
                    <input
                      type="password"
                      className="form-control"
                      placeholder="Current password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      required
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold text-dark">New Personal Password</label>
                    <input
                      type="password"
                      className="form-control"
                      placeholder="Min 6 characters"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold text-dark">Confirm New Password</label>
                    <input
                      type="password"
                      className="form-control"
                      placeholder="Re-enter password"
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div className="mt-3 d-flex justify-content-end">
                  <button type="submit" className="btn btn-outline-primary px-4 rounded-3" disabled={pwLoading}>
                    <i className="bi bi-key me-1"></i>
                    {pwLoading ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
};

export default Profiles;