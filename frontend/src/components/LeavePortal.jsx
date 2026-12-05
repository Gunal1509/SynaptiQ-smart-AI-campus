import { useState, useEffect, useCallback } from 'react';
import Layout from './Layout';
import { nodeApi } from '../services/api';

const LeavePortal = ({ defaultTab = 'leaves' }) => {
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [toast, setToast] = useState({ show: false, message: '', type: 'success' });

  // Leave Requests state
  const [leaves, setLeaves] = useState([]);
  const [loadingLeaves, setLoadingLeaves] = useState(true);
  const [submittingLeave, setSubmittingLeave] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    leave_type: 'Medical',
    from_date: '',
    to_date: '',
    reason: '',
  });

  // Campus Issues state
  const [issues, setIssues] = useState([]);
  const [loadingIssues, setLoadingIssues] = useState(true);
  const [submittingIssue, setSubmittingIssue] = useState(false);
  const [issueForm, setIssueForm] = useState({
    title: '',
    category: 'Academic',
    priority: 'medium',
    description: '',
  });

  const showToast = (message, type = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast({ show: false, message: '', type: 'success' }), 4000);
  };

  const refreshAll = useCallback(() => {
    nodeApi.get('/leaves')
      .then((res) => setLeaves(Array.isArray(res.data) ? res.data : []))
      .catch(() => {})
      .finally(() => setLoadingLeaves(false));

    nodeApi.get('/issues')
      .then((res) => setIssues(Array.isArray(res.data) ? res.data : []))
      .catch(() => {})
      .finally(() => setLoadingIssues(false));
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([nodeApi.get('/leaves'), nodeApi.get('/issues')]).then(([leavesRes, issuesRes]) => {
      if (cancelled) return;
      if (leavesRes.status === 'fulfilled' && Array.isArray(leavesRes.value.data)) {
        setLeaves(leavesRes.value.data);
      }
      if (issuesRes.status === 'fulfilled' && Array.isArray(issuesRes.value.data)) {
        setIssues(issuesRes.value.data);
      }
      setLoadingLeaves(false);
      setLoadingIssues(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmitLeave = async (e) => {
    e.preventDefault();
    if (!leaveForm.from_date || !leaveForm.to_date || !leaveForm.reason.trim()) {
      showToast('Please select dates and enter a reason for leave.', 'warning');
      return;
    }

    setSubmittingLeave(true);
    try {
      const res = await nodeApi.post('/leaves', leaveForm);
      showToast(res.data?.message || 'Leave request submitted!', 'success');
      setLeaveForm({ leave_type: 'Medical', from_date: '', to_date: '', reason: '' });
      refreshAll();
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to submit leave request.', 'danger');
    } finally {
      setSubmittingLeave(false);
    }
  };

  const handleCancelLeave = async (leaveId) => {
    if (!window.confirm('Cancel this pending leave request?')) return;
    try {
      await nodeApi.delete(`/leaves/${leaveId}`);
      setLeaves((prev) => prev.filter((l) => l.id !== leaveId));
      showToast('Leave request cancelled.', 'info');
    } catch (err) {
      showToast(err.response?.data?.message || 'Unable to cancel leave request.', 'danger');
    }
  };

  const handleSubmitIssue = async (e) => {
    e.preventDefault();
    if (!issueForm.title.trim() || !issueForm.description.trim()) {
      showToast('Please enter an issue title and description.', 'warning');
      return;
    }

    setSubmittingIssue(true);
    try {
      const res = await nodeApi.post('/issues', issueForm);
      showToast(res.data?.message || 'Issue reported to College Management!', 'success');
      setIssueForm({ title: '', category: 'Academic', priority: 'medium', description: '' });
      refreshAll();
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to submit issue.', 'danger');
    } finally {
      setSubmittingIssue(false);
    }
  };

  const leaveBadge = (status) => {
    if (status === 'approved') return 'bg-success-subtle text-success border border-success-subtle';
    if (status === 'rejected') return 'bg-danger-subtle text-danger border border-danger-subtle';
    return 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
  };

  const issueBadge = (status) => {
    if (status === 'resolved' || status === 'closed') return 'bg-success-subtle text-success border border-success-subtle';
    if (status === 'in_progress') return 'bg-primary-subtle text-primary border border-primary-subtle';
    return 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
  };

  return (
    <Layout>
      <div className="container-fluid p-0">
        <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-3 mb-4">
          <div>
            <h4 className="fw-bold text-dark mb-1">Student Leave &amp; Campus Helpdesk Portal</h4>
            <p className="text-muted small mb-0">
              Apply for academic/medical leave and report campus issues directly to College Management
            </p>
          </div>
          <div className="d-flex gap-2">
            <span className="badge bg-light text-secondary border rounded-pill px-3 py-2">
              <i className="bi bi-calendar-check me-1 text-primary"></i>
              {leaves.filter((l) => l.status === 'pending').length} Pending Leaves
            </span>
            <span className="badge bg-light text-secondary border rounded-pill px-3 py-2">
              <i className="bi bi-life-preserver me-1 text-primary"></i>
              {issues.filter((i) => i.status === 'open' || i.status === 'in_progress').length} Active Issues
            </span>
          </div>
        </div>

        {toast.show && (
          <div className={`alert alert-${toast.type} alert-dismissible fade show rounded-3 small mb-4 shadow-sm`} role="alert">
            <i className={`bi ${toast.type === 'success' ? 'bi-check-circle-fill' : 'bi-info-circle-fill'} me-2`}></i>
            {toast.message}
            <button
              type="button"
              className="btn-close"
              onClick={() => setToast({ show: false, message: '', type: 'success' })}
            ></button>
          </div>
        )}

        {/* Section Tabs */}
        <div className="card border rounded-4 p-2 bg-white shadow-sm mb-4">
          <div className="nav nav-pills nav-fill gap-2">
            <button
              type="button"
              className={`nav-link py-2 px-3 fw-semibold d-flex align-items-center justify-content-center gap-2 ${
                activeTab === 'leaves' ? 'active bg-primary text-white shadow-sm' : 'text-secondary'
              }`}
              onClick={() => setActiveTab('leaves')}
            >
              <i className="bi bi-calendar2-week"></i>
              <span>Leave Request Portal</span>
            </button>
            <button
              type="button"
              className={`nav-link py-2 px-3 fw-semibold d-flex align-items-center justify-content-center gap-2 ${
                activeTab === 'issues' ? 'active bg-primary text-white shadow-sm' : 'text-secondary'
              }`}
              onClick={() => setActiveTab('issues')}
            >
              <i className="bi bi-exclamation-octagon"></i>
              <span>Report &amp; Track Campus Issues</span>
            </button>
          </div>
        </div>

        {/* TAB 1: LEAVE REQUESTS */}
        {activeTab === 'leaves' && (
          <div className="row g-4 fade-slide-up">
            <div className="col-lg-5">
              <div className="card border rounded-4 p-4 bg-white shadow-sm">
                <h5 className="fw-bold text-dark mb-3">Apply for Leave</h5>
                <form onSubmit={handleSubmitLeave}>
                  <div className="mb-3">
                    <label className="form-label small fw-semibold text-dark">Leave Category</label>
                    <select
                      className="form-select"
                      value={leaveForm.leave_type}
                      onChange={(e) => setLeaveForm({ ...leaveForm, leave_type: e.target.value })}
                    >
                      <option value="Medical">Medical Leave</option>
                      <option value="On-Duty (Academic)">On-Duty (Academic / Hackathon / Event)</option>
                      <option value="Personal">Personal / Family Leave</option>
                      <option value="Emergency">Emergency Leave</option>
                    </select>
                  </div>

                  <div className="row g-3 mb-3">
                    <div className="col-6">
                      <label className="form-label small fw-semibold text-dark">From Date</label>
                      <input
                        type="date"
                        className="form-control"
                        value={leaveForm.from_date}
                        onChange={(e) => setLeaveForm({ ...leaveForm, from_date: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold text-dark">To Date</label>
                      <input
                        type="date"
                        className="form-control"
                        value={leaveForm.to_date}
                        min={leaveForm.from_date || undefined}
                        onChange={(e) => setLeaveForm({ ...leaveForm, to_date: e.target.value })}
                        required
                      />
                    </div>
                  </div>

                  <div className="mb-4">
                    <label className="form-label small fw-semibold text-dark">Reason &amp; Supporting Details</label>
                    <textarea
                      className="form-control"
                      rows={4}
                      placeholder="Explain your leave reason clearly for College Management approval..."
                      value={leaveForm.reason}
                      onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary w-100 py-2 d-flex align-items-center justify-content-center gap-2 shadow-sm"
                    disabled={submittingLeave}
                  >
                    {submittingLeave ? (
                      <>
                        <span className="spinner-border spinner-border-sm" role="status"></span>
                        <span>Submitting Request...</span>
                      </>
                    ) : (
                      <>
                        <i className="bi bi-send-check"></i>
                        <span>Submit Leave Request</span>
                      </>
                    )}
                  </button>
                </form>
              </div>
            </div>

            <div className="col-lg-7">
              <div className="card border rounded-4 p-4 bg-white shadow-sm h-100">
                <div className="d-flex justify-content-between align-items-center mb-3">
                  <h5 className="fw-bold text-dark mb-0">Your Leave Applications</h5>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary rounded-3"
                    onClick={refreshAll}
                  >
                    <i className="bi bi-arrow-clockwise me-1"></i>Refresh
                  </button>
                </div>

                {loadingLeaves ? (
                  <div className="text-center py-5">
                    <div className="spinner-border spinner-border-sm text-primary" role="status"></div>
                  </div>
                ) : leaves.length === 0 ? (
                  <div className="text-center py-5 border rounded-3 bg-light">
                    <i className="bi bi-calendar2-check fs-1 text-secondary opacity-50 mb-2 d-block"></i>
                    <h6 className="fw-semibold text-dark">No leave requests yet</h6>
                    <p className="small text-muted mb-0">Submit a request on the left to track College Management approval here.</p>
                  </div>
                ) : (
                  <div className="d-flex flex-column gap-3">
                    {leaves.map((item) => (
                      <div key={item.id} className="p-3 border rounded-3 bg-light">
                        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                          <div className="d-flex align-items-center gap-2">
                            <span className="fw-bold text-dark small">{item.leave_type}</span>
                            <span className="badge bg-white text-secondary border rounded-pill">
                              {item.total_days || 1} {item.total_days === 1 ? 'Day' : 'Days'}
                            </span>
                          </div>
                          <div className="d-flex align-items-center gap-2">
                            <span className={`badge rounded-pill px-3 py-1 text-capitalize ${leaveBadge(item.status)}`}>
                              {item.status}
                            </span>
                            {item.status === 'pending' && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-danger border-0 p-1"
                                title="Cancel Leave Request"
                                onClick={() => handleCancelLeave(item.id)}
                              >
                                <i className="bi bi-trash3"></i>
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="small text-muted mb-1 tabular-nums">
                          <i className="bi bi-calendar-range me-1 text-primary"></i>
                          {String(item.from_date).slice(0, 10)} to {String(item.to_date).slice(0, 10)}
                        </div>
                        <p className="small text-dark mb-0">{item.reason}</p>

                        {item.reviewer_note && (
                          <div className="mt-2 pt-2 border-top small text-secondary">
                            <strong className="text-dark">College Note:</strong> {item.reviewer_note}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CAMPUS ISSUES & HELPDESK */}
        {activeTab === 'issues' && (
          <div className="row g-4 fade-slide-up">
            <div className="col-lg-5">
              <div className="card border rounded-4 p-4 bg-white shadow-sm">
                <h5 className="fw-bold text-dark mb-3">Report a Campus Issue</h5>
                <form onSubmit={handleSubmitIssue}>
                  <div className="mb-3">
                    <label className="form-label small fw-semibold text-dark">Issue Title</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="e.g. Lab Wi-Fi disconnect or Hall ticket correction"
                      value={issueForm.title}
                      onChange={(e) => setIssueForm({ ...issueForm, title: e.target.value })}
                      required
                    />
                  </div>

                  <div className="row g-3 mb-3">
                    <div className="col-6">
                      <label className="form-label small fw-semibold text-dark">Category</label>
                      <select
                        className="form-select"
                        value={issueForm.category}
                        onChange={(e) => setIssueForm({ ...issueForm, category: e.target.value })}
                      >
                        <option value="Academic">Academic / Syllabus</option>
                        <option value="IT & Portal">IT &amp; Portal</option>
                        <option value="Examination">Examination Cell</option>
                        <option value="Hostel & Facility">Hostel &amp; Facility</option>
                        <option value="Fee & Admin">Fee &amp; Admin</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold text-dark">Priority</label>
                      <select
                        className="form-select"
                        value={issueForm.priority}
                        onChange={(e) => setIssueForm({ ...issueForm, priority: e.target.value })}
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    </div>
                  </div>

                  <div className="mb-4">
                    <label className="form-label small fw-semibold text-dark">Detailed Description</label>
                    <textarea
                      className="form-control"
                      rows={4}
                      placeholder="Describe the issue, location, or error details for College Management..."
                      value={issueForm.description}
                      onChange={(e) => setIssueForm({ ...issueForm, description: e.target.value })}
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary w-100 py-2 d-flex align-items-center justify-content-center gap-2 shadow-sm"
                    disabled={submittingIssue}
                  >
                    {submittingIssue ? (
                      <>
                        <span className="spinner-border spinner-border-sm" role="status"></span>
                        <span>Submitting Ticket...</span>
                      </>
                    ) : (
                      <>
                        <i className="bi bi-send-exclamation"></i>
                        <span>Submit Issue</span>
                      </>
                    )}
                  </button>
                </form>
              </div>
            </div>

            <div className="col-lg-7">
              <div className="card border rounded-4 p-4 bg-white shadow-sm h-100">
                <div className="d-flex justify-content-between align-items-center mb-3">
                  <h5 className="fw-bold text-dark mb-0">Submitted Issues &amp; Resolutions</h5>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary rounded-3"
                    onClick={refreshAll}
                  >
                    <i className="bi bi-arrow-clockwise me-1"></i>Refresh
                  </button>
                </div>

                {loadingIssues ? (
                  <div className="text-center py-5">
                    <div className="spinner-border spinner-border-sm text-primary" role="status"></div>
                  </div>
                ) : issues.length === 0 ? (
                  <div className="text-center py-5 border rounded-3 bg-light">
                    <i className="bi bi-shield-check fs-1 text-secondary opacity-50 mb-2 d-block"></i>
                    <h6 className="fw-semibold text-dark">No issues reported</h6>
                    <p className="small text-muted mb-0">Report any technical, academic, or campus issue to get help from College Management.</p>
                  </div>
                ) : (
                  <div className="d-flex flex-column gap-3">
                    {issues.map((item) => (
                      <div key={item.id} className="p-3 border rounded-3 bg-light">
                        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                          <div className="d-flex align-items-center gap-2 flex-wrap">
                            <span className="fw-bold text-dark">{item.title}</span>
                            <span className="badge bg-white text-secondary border rounded-pill">{item.category}</span>
                            <span className="badge bg-secondary-subtle text-secondary rounded-pill text-capitalize">
                              {item.priority}
                            </span>
                          </div>
                          <span className={`badge rounded-pill px-3 py-1 text-capitalize ${issueBadge(item.status)}`}>
                            {item.status.replace('_', ' ')}
                          </span>
                        </div>
                        <p className="small text-secondary mb-0">{item.description}</p>
                        {item.resolution_note && (
                          <div className="mt-2 pt-2 border-top small text-dark">
                            <strong>College Resolution:</strong> {item.resolution_note}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
};

export default LeavePortal;
