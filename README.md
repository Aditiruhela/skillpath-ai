# 🎓 SkillPath AI

### AI-Powered Adaptive Learning & Skill Verification Platform

SkillPath AI is a full-stack AI-powered learning platform that generates **personalized study roadmaps** based on a learner's goal, existing skills, skill gaps, available study time, and selected duration.

Instead of using fixed curricula, SkillPath dynamically determines **what can realistically be learned within the available time** and builds a structured progression:

**Learn → Complete Resources → Build Project → GitHub Verification → Pass Quiz → Unlock Next Week**

🌐 **Live Demo:** https://skillpath-frontend-ik2m.onrender.com

---

## 🚀 What Makes SkillPath Different?

Most learning-roadmap generators simply return a list of topics.

SkillPath creates an **adaptive learning workflow**.

It considers:

- 🎯 Target role or learning goal
- 🧠 Existing skills
- 📉 Skill gaps
- ⏱️ Study hours per day
- 📅 4, 5, or 6-week duration
- 🔗 Prerequisite relationships
- 📚 Realistic achievable scope

If a learner selects a short duration for a very broad subject, SkillPath does **not** claim that the entire domain can be mastered.

Instead, it prioritizes essential concepts and practical outcomes while deferring topics that cannot realistically fit.

> **SkillPath compresses scope, not learning quality.**

---

## ✨ Core Features

### 🧠 Adaptive AI Roadmap Generation

Generates personalized 4, 5, or 6-week roadmaps using the learner's available time and existing knowledge.

The system dynamically creates:

- Achievable learning outcome
- Included learning scope
- Deferred topics
- Prerequisite-aware progression
- Weekly learning objectives
- Depth levels
- Mini-projects

A learner studying **4 weeks × 1 hour/day** therefore receives a different achievable scope from someone studying **4 weeks × 4 hours/day**.

---

### 🎯 Dynamic Skill-Gap Analysis

SkillPath identifies:

- Already-covered skills
- Missing skills
- Skills mapped to roadmap weeks
- Previously unseen technologies/skills
- Duplicate and equivalent skill representations

Users can also hide skills they already know.

The architecture supports arbitrary skills without maintaining a hardcoded curriculum for every possible technology or domain.

---

### 📚 AI-Powered Learning Resources

Each roadmap week receives relevant learning resources based on its actual objectives and scope.

Resources are:

- Generated dynamically
- Loaded progressively
- Cached where appropriate
- Retryable independently
- Generated lazily for future weeks

Only the currently unlocked week requires immediate resource generation, reducing unnecessary AI requests.

---

### 💻 Mini-Projects & GitHub Verification

Every week includes a practical project.

The learner submits a public GitHub repository, which SkillPath evaluates through:

```text
GitHub Repository
        ↓
Repository Analysis
        ↓
Project-Specific Rubric
        ↓
AI-Assisted Semantic Review
        ↓
Verification Report
```

The audit is aligned with the learner's actual roadmap, so users are not evaluated on concepts that were intentionally deferred.

---

### 📝 Adaptive Checkpoint Quizzes

After completing the learning resources and passing project verification, the learner takes a checkpoint quiz.

Quizzes are:

- Week-specific
- Based on concepts actually taught
- Generated lazily
- Scope-aware

Passing the checkpoint unlocks the next week.

---

## 🔄 Learning Workflow

```text
Generate Personalized Roadmap
            ↓
     Complete Resources
            ↓
       Build Project
            ↓
 Submit GitHub Repository
            ↓
   Automated Verification
            ↓
      Pass Weekly Quiz
            ↓
      Unlock Next Week
```

---

## 🏗️ Architecture

```text
                    User
                     │
                     ▼
            ┌─────────────────┐
            │    Frontend     │
            │ HTML / CSS / JS │
            └────────┬────────┘
                     │ HTTPS
                     ▼
            ┌─────────────────┐
            │ FastAPI Backend │
            └────┬────┬────┬──┘
                 │    │    │
          ┌──────┘    │    └──────┐
          ▼           ▼           ▼
     Gemini API   GitHub API    SQLite
```

---

## 🛠️ Tech Stack

**Frontend**
- HTML5
- CSS3
- Vanilla JavaScript
- Modular JavaScript architecture

**Backend**
- Python
- FastAPI
- Pydantic
- Uvicorn
- HTTPX

**AI**
- Google Gemini API
- Structured JSON generation
- Adaptive scope planning
- Resource & quiz generation
- AI-assisted repository evaluation

**Database**
- SQLite
- WAL mode
- Persistent roadmap/progress storage
- Resource and skill canonicalization caching

**External Integration**
- GitHub API

**Deployment**
- Render Static Site — Frontend
- Render Web Service — Backend

---

## ⚡ AI & Performance Optimization

SkillPath minimizes unnecessary AI calls using:

- Lazy resource generation
- Lazy quiz generation
- Resource caching
- Skill canonicalization caching
- Request deduplication
- Quota-aware error handling
- Structured timeouts
- Progressive loading

A normal initial roadmap flow requires approximately:

```text
1 AI call → Roadmap + Adaptive Scope Plan
1 AI call → Week 1 Resources
```

Future resources and quizzes are generated only when required.

---

## 🔐 Production Reliability

The deployed application includes:

- Session-based API authentication
- Server-side rate limiting
- Production CORS restrictions
- Environment-based secret management
- Gemini quota handling
- Structured API errors
- Request timeout handling
- Database health checks
- External API failure handling
- Single-worker deployment safeguards

---

## 🧪 Testing & Evaluation

SkillPath includes **22 automated backend tests** covering areas such as:

- Adaptive duration planning
- Learning-budget calculation
- Roadmap validation
- Dynamic skill handling
- Database compatibility
- Resource generation pipeline
- Scope alignment
- API security
- Rate limiting
- Gemini failure handling

An offline roadmap evaluation framework also evaluates:

- Duration compliance
- Scope realism
- Prerequisite ordering
- Personalization
- Time sensitivity
- Duplicate topics
- Project alignment
- Unknown-skill robustness
- 4 vs 5 vs 6-week roadmap differences

Live AI quality metrics are kept separate from deterministic offline evaluation results.

---

## 📂 Project Structure

```text
skillpath-ai/
│
├── frontend/
│   ├── index.html
│   ├── style.css
│   ├── script.js
│   ├── config.js
│   ├── assets/
│   └── js/
│       ├── components/
│       ├── data/
│       ├── services/
│       └── utils/
│
├── backend/
│   ├── main.py
│   ├── database.py
│   ├── models/
│   ├── routers/
│   ├── services/
│   ├── evals/
│   └── tests/
│
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── API.md
│   ├── DATABASE.md
│   ├── AI_PIPELINE.md
│   ├── DEPLOYMENT.md
│   └── RESUME_INTERVIEW_BRIEF.md
│
├── .gitignore
└── README.md
```

---

## 💻 Run Locally

### 1. Clone the repository

```bash
git clone https://github.com/Aditiruhela/skillpath-ai.git
cd skillpath-ai
```

### 2. Start the backend

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Backend health check:

```text
http://127.0.0.1:8000/health
```

### 3. Configure environment variables

Create `backend/.env`:

```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=your_supported_gemini_model
GITHUB_TOKEN=your_github_token
```

Never commit real API keys or secrets.

### 4. Start the frontend

```bash
cd ../frontend
python -m http.server 3000
```

Open:

```text
http://127.0.0.1:3000
```

---

## 📖 Engineering Documentation

Detailed project documentation is available in [`docs/`](docs/):

| Document | Purpose |
|---|---|
| `PRD.md` | Product requirements & user flows |
| `ARCHITECTURE.md` | System architecture |
| `API.md` | Backend API contracts |
| `DATABASE.md` | Database design |
| `AI_PIPELINE.md` | AI generation architecture |
| `DEPLOYMENT.md` | Production deployment |
| `RESUME_INTERVIEW_BRIEF.md` | Engineering decisions & interview preparation |

---

## ⚠️ Current Limitations

- Gemini API usage depends on provider quota limits.
- Render's free backend tier may have a cold-start delay after inactivity.
- Current SQLite and in-memory architecture targets a single-worker portfolio/demo deployment.
- Large-scale deployment would require distributed persistence, caching, and durable background processing.
- Large-scale live AI quality evaluation is not yet automated.

---

## 🔮 Future Scope

Potential production-scale improvements include:

- PostgreSQL
- Redis caching
- Distributed rate limiting
- Durable background job queues
- Multi-worker deployment
- Prompt/version management
- Large-scale AI quality evaluation
- Human curriculum-review calibration
- A/B testing
- Production observability

---

## 👩‍💻 Author

**Aditi Ruhela**

Built as a full-stack AI engineering project focused on **personalized learning, adaptive curriculum planning, AI reliability, and practical skill verification**.
