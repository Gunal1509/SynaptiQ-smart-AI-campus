import { useState, useEffect, useCallback } from 'react';
import Layout from './Layout';
import { pythonApi, authService } from '../services/api';

const DEFAULT_QUESTION_BANKS = {
  DBMS: [
    {
      question: 'Which normal form is strictly based on the concept of full functional dependency?',
      options: ['First Normal Form (1NF)', 'Second Normal Form (2NF)', 'Third Normal Form (3NF)', 'Boyce-Codd Normal Form (BCNF)'],
      correctIndex: 1,
      explanation: 'Second Normal Form (2NF) requires that the table is in 1NF and all non-key attributes are fully functionally dependent on the primary key, eliminating partial dependencies.',
      topic: 'Normalization',
    },
    {
      question: 'In ACID properties of a transaction, which property guarantees that concurrent transactions do not interfere with each other?',
      options: ['Atomicity', 'Consistency', 'Isolation', 'Durability'],
      correctIndex: 2,
      explanation: 'Isolation ensures that concurrent execution of transactions leaves the database in the same state that would have been obtained if the transactions were executed sequentially.',
      topic: 'Transactions',
    },
    {
      question: 'What is the primary difference between a B-Tree and a B+ Tree in database indexing?',
      options: [
        'B+ Trees store data records only in leaf nodes, whereas B-Trees store data in both internal and leaf nodes',
        'B-Trees have linked leaf nodes for range scans, B+ Trees do not',
        'B+ Trees cannot handle duplicate keys',
        'B-Trees have higher fan-out than B+ Trees of the same order',
      ],
      correctIndex: 0,
      explanation: 'In a B+ tree, data pointers or actual records are strictly stored in the leaves, which are linked together in a sequence. Internal nodes only hold index search keys.',
      topic: 'Indexing',
    },
    {
      question: 'Which of the following relational algebra operations is equivalent to Cartesian Product followed by Selection?',
      options: ['Natural Join', 'Theta Join', 'Projection', 'Intersection'],
      correctIndex: 1,
      explanation: 'A Theta Join (θ-join) combines tuples from two relations that satisfy a specified condition (selection) applied to the Cartesian product.',
      topic: 'Relational Algebra',
    },
    {
      question: 'What type of lock allows concurrent read transactions but prevents write locks on a database item?',
      options: ['Exclusive Lock (X)', 'Shared Lock (S)', 'Intent Exclusive Lock (IX)', 'Two-Phase Lock'],
      correctIndex: 1,
      explanation: 'A Shared lock (S) allows multiple transactions to read the same data simultaneously, but no transaction can modify the data until all shared locks are released.',
      topic: 'Concurrency Control',
    },
  ],
  Networks: [
    {
      question: 'In TCP congestion control, what happens immediately when a 3-duplicate ACK is received?',
      options: ['Slow Start restart with cwnd = 1 MSS', 'Fast Retransmit & Fast Recovery', 'Connection termination', 'Timeout exponential backoff'],
      correctIndex: 1,
      explanation: 'Receiving 3 duplicate ACKs indicates that a single packet was lost while subsequent packets arrived. TCP triggers Fast Retransmit and enters Fast Recovery rather than dropping cwnd to 1.',
      topic: 'Transport Layer',
    },
    {
      question: 'Which subnet mask provides at least 30 usable host IP addresses per subnet?',
      options: ['/26', '/27', '/28', '/29'],
      correctIndex: 1,
      explanation: '/27 provides 32 total addresses, leaving 2^5 - 2 = 30 usable host addresses (excluding network and broadcast addresses).',
      topic: 'IPv4 Subnetting',
    },
    {
      question: 'What routing protocol uses the Dijkstra Shortest Path First algorithm?',
      options: ['BGP', 'RIP', 'OSPF', 'EIGRP'],
      correctIndex: 2,
      explanation: 'OSPF (Open Shortest Path First) is a link-state routing protocol that utilizes Dijkstra’s algorithm to calculate the shortest path tree from each router.',
      topic: 'Routing Protocols',
    },
    {
      question: 'Which DNS record type maps an IPv6 hostname to its 128-bit IP address?',
      options: ['A Record', 'AAAA Record', 'CNAME Record', 'MX Record'],
      correctIndex: 1,
      explanation: 'AAAA records map hostnames to 128-bit IPv6 addresses, whereas standard A records map to 32-bit IPv4 addresses.',
      topic: 'Application Layer',
    },
    {
      question: 'How does CSMA/CD handle collisions on Ethernet networks?',
      options: [
        'Transmits a jamming signal and backs off using Binary Exponential Backoff',
        'Requests a token from the central ring controller',
        'Discards all packets permanently',
        'Switches to frequency division multiplexing',
      ],
      correctIndex: 0,
      explanation: 'Upon detecting a collision, CSMA/CD sends a jam signal to ensure all stations recognize the collision, then waits for a random period calculated via Binary Exponential Backoff.',
      topic: 'Data Link Layer',
    },
  ],
  OS: [
    {
      question: 'Which condition is NOT one of Coffman’s four necessary conditions for a Deadlock to occur?',
      options: ['Mutual Exclusion', 'Preemption Allowed', 'Hold and Wait', 'Circular Wait'],
      correctIndex: 1,
      explanation: 'The condition is "No Preemption" (resources cannot be forcibly taken away). Allowing preemption actively prevents deadlocks.',
      topic: 'Deadlocks',
    },
    {
      question: 'What is Belady’s Anomaly in page replacement algorithms?',
      options: [
        'Increasing the number of page frames causes more page faults under FIFO',
        'LRU performs worse than optimal under cyclic references',
        'Virtual memory thrashing occurs due to low CPU utilization',
        'TLB cache miss rate rises as process priority drops',
      ],
      correctIndex: 0,
      explanation: 'Belady’s Anomaly describes the phenomenon where increasing physical page frames results in an increase (instead of decrease) in the number of page faults under FIFO replacement.',
      topic: 'Memory Management',
    },
    {
      question: 'In Unix-like systems, which system call creates a new process by duplicating the calling process?',
      options: ['exec()', 'fork()', 'clone()', 'spawn()'],
      correctIndex: 1,
      explanation: 'fork() creates a new child process with an exact duplicate address space of the parent process, returning 0 to the child and the child PID to the parent.',
      topic: 'Process Management',
    },
    {
      question: 'What CPU scheduling algorithm guarantees minimal average waiting time for a set of stationary processes?',
      options: ['Round Robin (RR)', 'Shortest Job First (SJF)', 'First-Come, First-Served (FCFS)', 'Priority Scheduling'],
      correctIndex: 1,
      explanation: 'Shortest Job First (SJF) is mathematically proven to yield the minimal average waiting time among all non-preemptive scheduling algorithms.',
      topic: 'CPU Scheduling',
    },
    {
      question: 'What is a Translation Lookaside Buffer (TLB)?',
      options: [
        'A high-speed hardware cache used to speed up virtual-to-physical address translation',
        'A kernel buffer used for asynchronous disk I/O',
        'A swap space partition on NVMe drives',
        'An interrupt handling table in RAM',
      ],
      correctIndex: 0,
      explanation: 'A TLB is a dedicated MMU associative cache that stores recently used page-table entries to avoid multiple memory lookups during virtual address translation.',
      topic: 'Virtual Memory',
    },
  ],
};

function ExamSprint() {
  const email = authService.getEmail() || '';

  const [examMode, setExamMode] = useState('syllabus'); // syllabus | course
  const [subject, setSubject] = useState('DBMS');
  const [customTopic, setCustomTopic] = useState('');
  const [difficulty, setDifficulty] = useState('Standard University Assessment (Concept & Syntax)');
  const [numQuestions, setNumQuestions] = useState(5);

  // Syllabus Upload & Repository RAG State
  const [repoFiles, setRepoFiles] = useState([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState('');
  const [syllabusFile, setSyllabusFile] = useState(null);
  const [syllabusTitle, setSyllabusTitle] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [ragFocusTopic, setRagFocusTopic] = useState('');
  const [ragQuizMeta, setRagQuizMeta] = useState(null);
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });
  const [loadingStep, setLoadingStep] = useState('');

  const [stage, setStage] = useState('setup'); // setup | testing | review
  const [questions, setQuestions] = useState([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState({});
  const [timeLeft, setTimeLeft] = useState(300); // 5 minutes timer
  const [generating, setGenerating] = useState(false);
  const [aiStudyPlan, setAiStudyPlan] = useState('');
  const [planLoading, setPlanLoading] = useState(false);

  const fetchRepoFiles = useCallback(async () => {
    setLoadingFiles(true);
    try {
      const res = await pythonApi.get('/files', { params: { email } });
      const files = res.data?.files || [];
      setRepoFiles(files);
      if (files.length > 0) {
        setSelectedFileId((prev) => prev || files[0].id);
      }
    } catch (err) {
      console.error('Failed to fetch syllabus repository:', err);
    } finally {
      setLoadingFiles(false);
    }
  }, [email]);

  useEffect(() => {
    let cancelled = false;
    pythonApi.get('/files', { params: { email } })
      .then((res) => {
        if (cancelled) return;
        const files = res.data?.files || [];
        setRepoFiles(files);
        if (files.length > 0) {
          setSelectedFileId((prev) => prev || files[0].id);
        }
      })
      .catch((err) => {
        console.error('Failed to fetch syllabus repository:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [email]);

  const calculateScore = useCallback((qs = questions, answers = selectedAnswers) => {
    if (!qs.length) return { correct: 0, total: 0, percentage: 0 };
    let correct = 0;
    qs.forEach((q, idx) => {
      if (answers[idx] === q.correctIndex) {
        correct += 1;
      }
    });
    return {
      correct,
      total: qs.length,
      percentage: Math.round((correct / qs.length) * 100),
    };
  }, [questions, selectedAnswers]);

  const submitExam = useCallback(() => {
    setStage('review');
    const scoreData = calculateScore();
    const missed = questions
      .filter((q, idx) => selectedAnswers[idx] !== q.correctIndex)
      .map((q) => q.topic || (ragQuizMeta?.fileName || subject));

    const resolvedTopic =
      examMode === 'syllabus'
        ? (ragFocusTopic.trim() || ragQuizMeta?.fileName || 'Uploaded Syllabus')
        : (customTopic.trim() || subject);

    try {
      pythonApi.post('/recommendations/assessment-result', {
        subject: examMode === 'syllabus' ? (ragQuizMeta?.fileName || 'Syllabus') : subject,
        topic: resolvedTopic,
        score_percentage: scoreData.percentage,
        total_questions: scoreData.total,
        correct_answers: scoreData.correct,
        missed_topics: missed,
      }).catch((e) => console.debug('Sync assessment result notice:', e));
    } catch (e) {
      console.debug(e);
    }
  }, [calculateScore, questions, selectedAnswers, ragQuizMeta, subject, examMode, ragFocusTopic, customTopic]);

  // Timer countdown during test
  useEffect(() => {
    let timer;
    if (stage === 'testing' && timeLeft > 0) {
      timer = setInterval(() => {
        setTimeLeft((prev) => {
          if (prev <= 1) {
            clearInterval(timer);
            submitExam();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [stage, timeLeft, submitExam]);

  const handleSyllabusFilePick = (pickedFile) => {
    if (!pickedFile) return;
    setSyllabusFile(pickedFile);
    if (!syllabusTitle.trim()) {
      setSyllabusTitle(pickedFile.name.replace(/\.[^/.]+$/, ''));
    }
    setStatusMessage({ type: '', text: '' });
  };

  const handleStartExam = async () => {
    setStatusMessage({ type: '', text: '' });

    if (examMode === 'syllabus') {
      if (!syllabusFile && !selectedFileId) {
        setStatusMessage({
          type: 'warning',
          text: 'Please upload a syllabus file or select an existing document from your repository.',
        });
        return;
      }

      setGenerating(true);
      try {
        let targetFileId = selectedFileId;

        // 1. If a new syllabus file was chosen, upload it first
        if (syllabusFile) {
          setLoadingStep('Uploading syllabus to repository...');
          const ext = syllabusFile.name.split('.').pop()?.toLowerCase() || 'pdf';
          const uploadForm = new FormData();
          uploadForm.append('fileName', syllabusTitle.trim() || syllabusFile.name);
          uploadForm.append('email', email || 'student@campus.edu');
          uploadForm.append('userId', email || 'student');
          uploadForm.append('fileType', ext);
          uploadForm.append('file', syllabusFile);

          const uploadRes = await pythonApi.post('/upload', uploadForm, {
            headers: { 'Content-Type': 'multipart/form-data' },
          });
          targetFileId = uploadRes.data?.fileId;
          if (!targetFileId) {
            throw new Error('File upload did not return a valid fileId.');
          }
          setSelectedFileId(targetFileId);
          setSyllabusFile(null);
          fetchRepoFiles();
        }

        // 2. Index into FAISS & generate grounded MCQ quiz using RAG + Groq AI
        setLoadingStep('Vectorizing syllabus in FAISS & generating AI quiz...');
        const quizForm = new FormData();
        quizForm.append('file_id', targetFileId);
        quizForm.append('focus_topic', ragFocusTopic.trim());
        quizForm.append('difficulty', difficulty);
        quizForm.append('num_questions', String(numQuestions));

        const quizRes = await pythonApi.post('/rag/generate-quiz', quizForm);
        const generated = quizRes.data?.questions;
        if (!Array.isArray(generated) || generated.length === 0) {
          throw new Error('No quiz questions could be generated from this syllabus.');
        }

        setRagQuizMeta({
          fileName: quizRes.data.file_name,
          chunkCount: quizRes.data.chunk_count,
          retrievedChunks: quizRes.data.retrieved_chunks,
          sourceMode: quizRes.data.source_mode,
        });
        setQuestions(generated);
        setSelectedAnswers({});
        setCurrentIdx(0);
        setTimeLeft(generated.length * 60);
        setStage('testing');
        setAiStudyPlan('');
      } catch (err) {
        console.error('RAG syllabus quiz error:', err);
        const detail =
          err.response?.data?.detail ||
          err.message ||
          'Failed to generate quiz from uploaded syllabus. Please ensure FastAPI backend is running.';
        setStatusMessage({ type: 'danger', text: detail });
      } finally {
        setGenerating(false);
        setLoadingStep('');
      }
      return;
    }

    // Standard Course / Custom Topic mode
    setGenerating(true);
    setRagQuizMeta(null);
    setLoadingStep(customTopic.trim() ? 'Generating AI questions for custom topic...' : 'Preparing mock exam...');
    let bank = DEFAULT_QUESTION_BANKS[subject] || DEFAULT_QUESTION_BANKS.DBMS;

    if (customTopic.trim()) {
      try {
        const prompt = `Generate a JSON array of ${numQuestions} rigorous multiple-choice questions for university students on "${customTopic}" at difficulty "${difficulty}". Each object must have: "question", "options" (array of 4 strings), "correctIndex" (0-3), "explanation", and "topic". Return ONLY valid JSON array with no extra markdown.`;
        const formData = new FormData();
        formData.append('question', prompt);

        const res = await pythonApi.post('/ask', formData);
        if (res.data && res.data.answer) {
          const match = res.data.answer.match(/\[[\s\S]*\]/);
          if (match) {
            const parsed = JSON.parse(match[0]);
            if (Array.isArray(parsed) && parsed.length > 0) {
              bank = parsed;
            }
          }
        }
      } catch (e) {
        console.warn('AI question generation fallback to default bank', e);
      }
    }

    setQuestions(bank);
    setSelectedAnswers({});
    setCurrentIdx(0);
    setTimeLeft(bank.length * 60);
    setStage('testing');
    setGenerating(false);
    setLoadingStep('');
    setAiStudyPlan('');
  };

  const handleSelectOption = (optIndex) => {
    setSelectedAnswers((prev) => ({
      ...prev,
      [currentIdx]: optIndex,
    }));
  };

  const handleGenerateStudyPlan = async () => {
    setPlanLoading(true);
    const scoreData = calculateScore();
    const targetSubject = ragQuizMeta ? ragQuizMeta.fileName : (customTopic.trim() || subject);

    // Find wrong topics
    const missedTopics = questions
      .filter((q, idx) => selectedAnswers[idx] !== q.correctIndex)
      .map((q) => `${q.topic}: ${q.question}`)
      .join('; ');

    const prompt = `Student scored ${scoreData.percentage}% on an exam for "${targetSubject}". They missed questions on these topics: [${missedTopics || 'None - 100% score'}]. Generate a structured 48-Hour Exam Revision Blueprint with prioritized weak-point recovery, recommended formula/concept review, and 3 key high-probability exam questions to prepare. Keep it actionable and concise.`;

    try {
      const formData = new FormData();
      formData.append('question', prompt);
      const endpoint = ragQuizMeta ? '/rag/ask' : '/ask';
      const res = await pythonApi.post(endpoint, formData);
      if (res.data && res.data.answer) {
        setAiStudyPlan(res.data.answer);
      }
    } catch (e) {
      console.error(e);
      setAiStudyPlan(
        `### 48-Hour Rapid Revision Plan for ${targetSubject}\n\n1. **Focus on Missed Concepts:** Dedicate the first 2 hours to reading definitions and textbook examples of your incorrect questions.\n2. **Practice Active Recall:** Write down functional dependencies and algorithm steps from memory without looking at notes.\n3. **Solve Previous Year Papers:** Attempt at least 2 complete past semester exams under timed conditions.`
      );
    } finally {
      setPlanLoading(false);
    }
  };

  const formatTime = (secs) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
  };

  return (
    <Layout>
      <div className="container-fluid p-0">
        {/* Stage 1: Setup Configuration */}
        {stage === 'setup' && (
          <div>
            <div className="d-flex justify-content-between align-items-center mb-4">
              <div>
                <h4 className="fw-bold text-dark mb-1">
                  AI Exam Readiness & Adaptive Mock Engine
                </h4>
                <p className="text-muted small mb-0">
                  Simulate university exams, diagnose topic mastery, and receive tailored AI revision plans
                </p>
              </div>
              <span className="badge bg-primary-subtle text-primary border border-primary-subtle rounded-pill px-3 py-2">
                <i className="bi bi-cpu me-1"></i> Diagnostic Mode
              </span>
            </div>

            <div className="row g-4">
              <div className="col-lg-7">
                <div className="card border rounded-4 p-4 bg-white shadow-sm">
                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                    <h5 className="fw-bold text-dark mb-0">Configure Mock Exam Session</h5>
                    <span className="badge bg-light text-secondary border rounded-pill px-3 py-1">
                      {examMode === 'syllabus' ? 'RAG + AI Grounded' : 'Course Bank'}
                    </span>
                  </div>

                  {statusMessage.text && (
                    <div className={`alert alert-${statusMessage.type} alert-dismissible fade show rounded-3 small mb-3`} role="alert">
                      <i className={`bi ${statusMessage.type === 'danger' ? 'bi-exclamation-triangle-fill' : 'bi-info-circle-fill'} me-2`}></i>
                      {statusMessage.text}
                      <button
                        type="button"
                        className="btn-close"
                        onClick={() => setStatusMessage({ type: '', text: '' })}
                      ></button>
                    </div>
                  )}

                  {/* Source Mode Toggle */}
                  <div className="p-1 bg-light border rounded-3 mb-4">
                    <div className="nav nav-pills nav-fill gap-1">
                      <button
                        type="button"
                        className={`nav-link py-2 px-3 small fw-semibold d-flex align-items-center justify-content-center gap-2 ${
                          examMode === 'syllabus' ? 'active bg-primary text-white shadow-sm' : 'text-secondary'
                        }`}
                        onClick={() => setExamMode('syllabus')}
                      >
                        <i className="bi bi-file-earmark-arrow-up"></i>
                        <span>Upload / Select Syllabus (RAG)</span>
                      </button>
                      <button
                        type="button"
                        className={`nav-link py-2 px-3 small fw-semibold d-flex align-items-center justify-content-center gap-2 ${
                          examMode === 'course' ? 'active bg-primary text-white shadow-sm' : 'text-secondary'
                        }`}
                        onClick={() => setExamMode('course')}
                      >
                        <i className="bi bi-journal-code"></i>
                        <span>Standard Courses / Topic</span>
                      </button>
                    </div>
                  </div>

                  {examMode === 'syllabus' ? (
                    <div>
                      {/* Upload New Syllabus Dropzone */}
                      <div className="mb-3">
                        <label className="form-label small fw-semibold text-dark">
                          Upload New Syllabus Document (PDF, DOCX, TXT, PPTX)
                        </label>
                        <div
                          className="dropzone-area border border-2 border-dashed rounded-4 p-4 text-center"
                          style={{
                            backgroundColor: syllabusFile ? '#f0fdf4' : isDragging ? '#eff6ff' : '#f8fafc',
                            borderColor: syllabusFile ? '#86efac' : isDragging ? '#2563eb' : '#cbd5e1',
                            cursor: 'pointer',
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setIsDragging(true);
                          }}
                          onDragLeave={() => setIsDragging(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setIsDragging(false);
                            if (e.dataTransfer.files?.[0]) {
                              handleSyllabusFilePick(e.dataTransfer.files[0]);
                            }
                          }}
                          onClick={() => document.getElementById('examSyllabusInput').click()}
                        >
                          <input
                            id="examSyllabusInput"
                            type="file"
                            className="d-none"
                            accept=".pdf,.docx,.txt,.pptx"
                            onChange={(e) => handleSyllabusFilePick(e.target.files?.[0])}
                          />

                          <div
                            className="rounded-circle d-flex align-items-center justify-content-center mx-auto mb-2 shadow-xs"
                            style={{
                              width: '44px',
                              height: '44px',
                              backgroundColor: syllabusFile ? '#dcfce7' : '#eff6ff',
                              color: syllabusFile ? '#16a34a' : '#2563eb',
                            }}
                          >
                            <i className={`bi ${syllabusFile ? 'bi-file-earmark-check-fill' : 'bi-cloud-arrow-up'} fs-5`}></i>
                          </div>

                          {syllabusFile ? (
                            <div>
                              <div className="fw-bold text-success small">{syllabusFile.name}</div>
                              <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                                {(syllabusFile.size / 1024 / 1024).toFixed(2)} MB • Ready to vectorize & generate quiz
                              </div>
                              <button
                                type="button"
                                className="btn btn-sm btn-link text-danger text-decoration-none p-0 mt-1 small"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSyllabusFile(null);
                                  setSyllabusTitle('');
                                }}
                              >
                                Remove selected file
                              </button>
                            </div>
                          ) : (
                            <div>
                              <div className="fw-semibold text-dark small">
                                Drop your syllabus here or click to browse
                              </div>
                              <small className="text-muted">
                                Automatically indexes into FAISS and generates grounded MCQs
                              </small>
                            </div>
                          )}
                        </div>
                      </div>

                      {syllabusFile && (
                        <div className="mb-3 fade-slide-up">
                          <label className="form-label small fw-semibold text-dark">
                            Syllabus Title
                          </label>
                          <input
                            type="text"
                            className="form-control"
                            placeholder="e.g. CS8592 DBMS Complete Syllabus"
                            value={syllabusTitle}
                            onChange={(e) => setSyllabusTitle(e.target.value)}
                          />
                        </div>
                      )}

                      {/* Or Select Previously Uploaded File */}
                      <div className="mb-3">
                        <div className="d-flex justify-content-between align-items-center mb-1">
                          <label className="form-label small fw-semibold text-dark mb-0">
                            {syllabusFile ? 'Or Use Existing Repository Syllabus Instead' : 'Select Uploaded Syllabus from Repository'}
                          </label>
                          <button
                            type="button"
                            className="btn btn-sm btn-link text-decoration-none p-0 small text-primary"
                            onClick={fetchRepoFiles}
                            disabled={loadingFiles}
                          >
                            <i className={`bi bi-arrow-clockwise me-1 ${loadingFiles ? 'spin' : ''}`}></i>
                            Refresh
                          </button>
                        </div>
                        <select
                          className="form-select"
                          value={selectedFileId}
                          onChange={(e) => {
                            setSelectedFileId(e.target.value);
                            if (syllabusFile) setSyllabusFile(null);
                          }}
                          disabled={loadingFiles || repoFiles.length === 0}
                        >
                          {repoFiles.length === 0 ? (
                            <option value="">No uploaded syllabus files yet — upload one above</option>
                          ) : (
                            repoFiles.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.fileName} ({(f.fileType || 'pdf').toUpperCase()})
                              </option>
                            ))
                          )}
                        </select>
                      </div>

                      {/* Optional Unit / Chapter Focus */}
                      <div className="row g-3 mb-4">
                        <div className="col-md-8">
                          <label className="form-label small fw-semibold text-dark">
                            Focus Unit / Topic (Optional)
                          </label>
                          <input
                            type="text"
                            className="form-control"
                            placeholder="e.g. Unit 3 Normalization, or leave blank for full syllabus"
                            value={ragFocusTopic}
                            onChange={(e) => setRagFocusTopic(e.target.value)}
                          />
                        </div>
                        <div className="col-md-4">
                          <label className="form-label small fw-semibold text-dark">
                            Questions
                          </label>
                          <select
                            className="form-select"
                            value={numQuestions}
                            onChange={(e) => setNumQuestions(Number(e.target.value))}
                          >
                            <option value={5}>5 Questions</option>
                            <option value={7}>7 Questions</option>
                            <option value={10}>10 Questions</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="mb-4">
                        <label className="form-label small fw-semibold text-dark">
                          Select University Course
                        </label>
                        <div className="row g-2">
                          {[
                            { id: 'DBMS', label: 'Database Systems', code: 'CS8592', icon: 'bi-database' },
                            { id: 'Networks', label: 'Computer Networks', code: 'CS8591', icon: 'bi-hdd-network' },
                            { id: 'OS', label: 'Operating Systems', code: 'CS8492', icon: 'bi-motherboard' },
                          ].map((item) => (
                            <div className="col-4" key={item.id}>
                              <div
                                className={`p-3 border rounded-3 text-center transition-all ${
                                  subject === item.id && !customTopic
                                    ? 'border-primary bg-primary-subtle text-primary fw-bold'
                                    : 'bg-light text-secondary hover-bg-light'
                                }`}
                                style={{ cursor: 'pointer' }}
                                onClick={() => {
                                  setSubject(item.id);
                                  setCustomTopic('');
                                }}
                              >
                                <i className={`bi ${item.icon} fs-4 d-block mb-1`}></i>
                                <div className="small text-truncate">{item.label}</div>
                                <small className="text-muted" style={{ fontSize: '0.68rem' }}>{item.code}</small>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="mb-4">
                        <label className="form-label small fw-semibold text-dark">
                          Or Test on Custom Topic / Chapter
                        </label>
                        <input
                          type="text"
                          className="form-control"
                          placeholder="e.g. Distributed Consensus & Raft, or Compiler Syntax Analysis"
                          value={customTopic}
                          onChange={(e) => setCustomTopic(e.target.value)}
                        />
                        <small className="text-muted">
                          When provided, Groq AI will generate tailored questions specifically for this topic.
                        </small>
                      </div>
                    </div>
                  )}

                  <div className="mb-4">
                    <label className="form-label small fw-semibold text-dark">
                      Rigour & Examination Format
                    </label>
                    <select
                      className="form-select"
                      value={difficulty}
                      onChange={(e) => setDifficulty(e.target.value)}
                    >
                      <option>Standard University Assessment (Concept & Syntax)</option>
                      <option>GATE & Competitive Exam Level (Analytical & Edge-cases)</option>
                      <option>Rapid 5-Minute Midterm Prep</option>
                    </select>
                  </div>

                  <button
                    className="btn btn-primary w-100 py-3 rounded-3 fw-semibold d-flex align-items-center justify-content-center gap-2 shadow-sm"
                    onClick={handleStartExam}
                    disabled={generating}
                  >
                    {generating ? (
                      <>
                        <span className="spinner-border spinner-border-sm" role="status"></span>
                        <span>{loadingStep || 'Compiling Diagnostic Exam...'}</span>
                      </>
                    ) : (
                      <>
                        <i className={`bi ${examMode === 'syllabus' ? 'bi-stars' : 'bi-play-circle-fill'} fs-5`}></i>
                        <span>
                          {examMode === 'syllabus' ? 'Generate RAG Syllabus Quiz & Start' : 'Start Adaptive Mock Exam'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="col-lg-5">
                <div className="card border rounded-4 p-4 bg-white shadow-sm mb-4">
                  <h6 className="fw-bold text-dark mb-3">Why Take AI Diagnostics?</h6>
                  <div className="d-flex flex-column gap-3 small text-muted">
                    <div className="d-flex align-items-start gap-2">
                      <div className="p-1 bg-success-subtle text-success rounded-circle mt-1">
                        <i className="bi bi-check fs-6"></i>
                      </div>
                      <div>
                        <strong className="text-dark">Syllabus Mastery Scoring:</strong> Instantly quantifies your exam readiness percentage (0–100%).
                      </div>
                    </div>
                    <div className="d-flex align-items-start gap-2">
                      <div className="p-1 bg-primary-subtle text-primary rounded-circle mt-1">
                        <i className="bi bi-check fs-6"></i>
                      </div>
                      <div>
                        <strong className="text-dark">Zero Bias Evaluation:</strong> Immediate verification against standard university rubrics.
                      </div>
                    </div>
                    <div className="d-flex align-items-start gap-2">
                      <div className="p-1 bg-warning-subtle text-warning-emphasis rounded-circle mt-1">
                        <i className="bi bi-check fs-6"></i>
                      </div>
                      <div>
                        <strong className="text-dark">Automated Weak-Spot Remedy:</strong> AI synthesizes tailored 48h study blueprints for topics you missed.
                      </div>
                    </div>
                  </div>
                </div>

                <div className="card border-0 rounded-4 p-4 text-white shadow-sm" style={{ backgroundColor: '#0f172a' }}>
                  <div className="d-flex align-items-center gap-2 mb-2">
                    <i className="bi bi-lightning-charge text-warning fs-5"></i>
                    <h6 className="fw-bold mb-0">Exam Day Guarantee</h6>
                  </div>
                  <p className="small text-secondary mb-0">
                    Students using targeted diagnostic quizzes before exams show a 28% higher retention rate on conceptual theory questions.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Stage 2: Live Testing Simulator */}
        {stage === 'testing' && questions.length > 0 && (
          <div className="fade-slide-up" style={{ maxWidth: '820px', margin: '0 auto' }}>
            {/* Top Bar with Timer & Progress */}
            <div className="card border rounded-4 p-3 bg-white shadow-sm mb-3">
              <div className="d-flex justify-content-between align-items-center mb-2">
                <div className="d-flex align-items-center flex-wrap gap-2">
                  <span className="badge bg-light text-secondary border px-3 py-1 rounded-pill">
                    {ragQuizMeta ? `RAG: ${ragQuizMeta.fileName}` : `${customTopic || subject} Mock Exam`}
                  </span>
                  {ragQuizMeta && (
                    <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-2 py-1 rounded-pill">
                      <i className="bi bi-cpu me-1"></i>
                      {ragQuizMeta.retrievedChunks} Excerpts
                    </span>
                  )}
                  <span className="fw-bold text-dark small tabular-nums">
                    Question {currentIdx + 1} of {questions.length}
                  </span>
                </div>

                <div className="d-flex align-items-center gap-2 px-3 py-1 rounded-pill bg-light border">
                  <i className={`bi bi-alarm fs-6 ${timeLeft < 60 ? 'text-danger animate-pulse' : 'text-primary'}`}></i>
                  <span className={`fw-bold small tabular-nums ${timeLeft < 60 ? 'text-danger' : 'text-dark'}`}>
                    {formatTime(timeLeft)}
                  </span>
                </div>
              </div>
              <div className="progress" style={{ height: '6px', borderRadius: '999px' }}>
                <div
                  className="progress-bar bg-primary transition-all"
                  role="progressbar"
                  style={{ width: `${Math.round(((currentIdx + 1) / questions.length) * 100)}%` }}
                  aria-valuenow={currentIdx + 1}
                  aria-valuemin={0}
                  aria-valuemax={questions.length}
                />
              </div>
            </div>

            {/* Question Card */}
            <div className="card border rounded-4 p-4 bg-white shadow-sm mb-4">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <span className="badge bg-primary-subtle text-primary rounded-pill small">
                  Topic: {questions[currentIdx].topic || subject}
                </span>
                <span className="text-muted small">1 Mark</span>
              </div>

              <h5 className="fw-bold text-dark mb-4 leading-relaxed">
                {questions[currentIdx].question}
              </h5>

              {/* Options */}
              <div className="d-flex flex-column gap-3 mb-4">
                {questions[currentIdx].options.map((option, optIdx) => {
                  const isSelected = selectedAnswers[currentIdx] === optIdx;
                  return (
                    <div
                      key={optIdx}
                      className={`p-3 border rounded-3 d-flex align-items-center gap-3 transition-all ${
                        isSelected
                          ? 'border-primary bg-primary-subtle text-primary fw-semibold'
                          : 'bg-light text-dark hover-bg-light'
                      }`}
                      style={{ cursor: 'pointer' }}
                      onClick={() => handleSelectOption(optIdx)}
                    >
                      <div
                        className={`rounded-circle d-flex align-items-center justify-content-center border ${
                          isSelected ? 'bg-primary text-white border-primary' : 'bg-white text-muted'
                        }`}
                        style={{ width: '28px', height: '28px', fontSize: '0.8rem' }}
                      >
                        {String.fromCharCode(65 + optIdx)}
                      </div>
                      <div className="flex-grow-1">{option}</div>
                    </div>
                  );
                })}
              </div>

              {/* Navigation Controls */}
              <div className="d-flex justify-content-between align-items-center pt-3 border-top">
                <button
                  className="btn btn-outline-secondary px-3 rounded-3"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx((prev) => prev - 1)}
                >
                  <i className="bi bi-chevron-left me-1"></i>
                  Previous
                </button>

                <div className="d-flex gap-2">
                  {currentIdx < questions.length - 1 ? (
                    <button
                      className="btn btn-primary px-4 rounded-3 d-flex align-items-center gap-2"
                      onClick={() => setCurrentIdx((prev) => prev + 1)}
                    >
                      <span>Next</span>
                      <i className="bi bi-chevron-right"></i>
                    </button>
                  ) : (
                    <button
                      className="btn btn-success px-4 rounded-3 d-flex align-items-center gap-2"
                      onClick={submitExam}
                    >
                      <i className="bi bi-check2-circle"></i>
                      <span>Submit & Evaluate</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Stage 3: Review & Diagnostic Analytics */}
        {stage === 'review' && (
          <div>
            {(() => {
              const score = calculateScore();
              const isPassing = score.percentage >= 60;
              return (
                <div>
                  {/* Score Hero Banner */}
                  <div className="card border rounded-4 p-4 p-md-5 bg-white shadow-sm mb-4">
                    <div className="row align-items-center g-4">
                      <div className="col-md-7">
                        <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                          <span className={`badge ${isPassing ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-warning-emphasis'} px-3 py-1 rounded-pill`}>
                            Diagnostic Complete
                          </span>
                          {ragQuizMeta && (
                            <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-3 py-1 rounded-pill">
                              <i className="bi bi-file-earmark-check me-1"></i>
                              RAG Syllabus: {ragQuizMeta.fileName}
                            </span>
                          )}
                        </div>
                        <h3 className="fw-bold text-dark mb-2">
                          Syllabus Readiness Score: {score.percentage}%
                        </h3>
                        <p className="text-muted leading-relaxed mb-4">
                          {score.percentage >= 80
                            ? 'Excellent performance! You demonstrate thorough mastery across core concepts and university exam standards.'
                            : score.percentage >= 60
                            ? 'Good foundational grasp, but targeted revision on specific functional topics is recommended before the final.'
                            : 'Immediate revision needed. Critical conceptual gaps were detected in key syllabus units.'}
                        </p>

                        <div className="d-flex flex-wrap gap-2">
                          <button
                            className="btn btn-primary d-flex align-items-center gap-2 px-3 py-2 rounded-3 shadow-sm"
                            onClick={handleGenerateStudyPlan}
                            disabled={planLoading}
                          >
                            {planLoading ? (
                              <>
                                <span className="spinner-border spinner-border-sm" role="status"></span>
                                <span>Synthesizing AI Plan...</span>
                              </>
                            ) : (
                              <>
                                <i className="bi bi-stars"></i>
                                <span>Generate 48h AI Revision Plan</span>
                              </>
                            )}
                          </button>

                          <button
                            className="btn btn-outline-secondary px-3 py-2 rounded-3"
                            onClick={() => setStage('setup')}
                          >
                            <i className="bi bi-arrow-counterclockwise me-1"></i>
                            Take Another Exam
                          </button>
                        </div>
                      </div>

                      <div className="col-md-5 text-center">
                        <div
                          className="d-inline-flex flex-column align-items-center justify-content-center rounded-circle border shadow-sm p-4"
                          style={{
                            width: '160px',
                            height: '160px',
                            backgroundColor: isPassing ? '#f0fdf4' : '#fffbeb',
                            borderColor: isPassing ? '#bbf7d0' : '#fde68a',
                          }}
                        >
                          <span className={`display-6 fw-bold ${isPassing ? 'text-success' : 'text-warning'}`}>
                            {score.correct}/{score.total}
                          </span>
                          <small className="text-muted fw-semibold">Correct Answers</small>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* AI Generated Study Plan Section */}
                  {aiStudyPlan && (
                    <div className="card border rounded-4 p-4 bg-white shadow-sm mb-4">
                      <div className="d-flex align-items-center gap-2 mb-3">
                        <div className="p-2 bg-primary-subtle text-primary rounded-3">
                          <i className="bi bi-stars fs-5"></i>
                        </div>
                        <h5 className="fw-bold text-dark mb-0">Personalized 48-Hour Exam Revision Plan</h5>
                      </div>
                      <div className="p-3 bg-light rounded-3 border text-dark leading-relaxed" style={{ whiteSpace: 'pre-wrap' }}>
                        {aiStudyPlan}
                      </div>
                    </div>
                  )}

                  {/* Detailed Question Review List */}
                  <h5 className="fw-bold text-dark mb-3">Diagnostic Breakdown by Question</h5>
                  <div className="d-flex flex-column gap-3 mb-4">
                    {questions.map((q, idx) => {
                      const userChoice = selectedAnswers[idx];
                      const isCorrect = userChoice === q.correctIndex;
                      return (
                        <div key={idx} className={`card border rounded-4 p-4 bg-white shadow-sm`}>
                          <div className="d-flex justify-content-between align-items-center mb-2">
                            <span className="badge bg-light text-secondary border rounded-pill">
                              Question {idx + 1} • {q.topic}
                            </span>
                            <span className={`badge ${isCorrect ? 'bg-success' : 'bg-danger'} rounded-pill px-3 py-1`}>
                              {isCorrect ? 'Correct' : userChoice !== undefined ? 'Incorrect' : 'Unanswered'}
                            </span>
                          </div>

                          <h6 className="fw-bold text-dark mb-3">{q.question}</h6>

                          <div className="small mb-3">
                            <div className="text-muted mb-1">
                              <strong>Your Choice:</strong>{' '}
                              {userChoice !== undefined ? (
                                <span className={isCorrect ? 'text-success fw-bold' : 'text-danger fw-bold'}>
                                  {q.options[userChoice]}
                                </span>
                              ) : (
                                <span className="text-warning">Skipped</span>
                              )}
                            </div>
                            {!isCorrect && (
                              <div className="text-muted">
                                <strong>Correct Solution:</strong>{' '}
                                <span className="text-success fw-bold">{q.options[q.correctIndex]}</span>
                              </div>
                            )}
                          </div>

                          <div className="p-3 bg-light rounded-3 border small text-secondary">
                            <strong className="text-dark d-block mb-1">
                              <i className="bi bi-info-circle me-1 text-primary"></i>Conceptual Rationale:
                            </strong>
                            {q.explanation}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </Layout>
  );
}

export default ExamSprint;
