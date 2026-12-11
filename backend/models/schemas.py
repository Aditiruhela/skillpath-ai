"""
Pydantic schemas and strict input validators for plans, submissions, quizzes, and reports.
"""

from typing import Any, List, Optional
from pydantic import BaseModel, Field


class GenerateRequest(BaseModel):
    payload: dict
    systemInstruction: Optional[str] = None


class PlanWeekInput(BaseModel):
    weekNumber: int = Field(..., ge=1, le=24)
    focusSkills: List[Any] = Field(default_factory=list)
    title: str = Field(..., min_length=1, max_length=300)
    description: str = Field(default="", max_length=2500)
    learningObjectives: List[str] = Field(default_factory=list)
    resources: List[dict[str, Any]] = Field(default_factory=list)
    estimatedHours: str = Field(default="6-8 hrs/week", max_length=80)
    depthLevel: Optional[str] = Field(default=None, max_length=60)
    prerequisiteSkills: List[str] = Field(default_factory=list)
    miniProject: str = Field(..., min_length=1, max_length=3000)
    projectSpec: Optional[dict[str, Any]] = Field(default=None)
    quiz: dict[str, Any] = Field(default_factory=lambda: {"questions": []})


class RegisterPlanRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=120)
    targetRole: str = Field(..., min_length=1, max_length=150)
    planTrack: Optional[str] = Field(default="Personalized Skill-Gap Track", max_length=150)
    summary: str = Field(default="", max_length=2000)
    existingSkills: List[Any] = Field(default_factory=list)
    missingSkills: List[Any] = Field(default_factory=list)
    hideKnown: Optional[bool] = Field(default=None)
    requestedDurationWeeks: Optional[int] = Field(default=None, ge=1, le=24)
    hoursPerDay: Optional[float] = Field(default=None, ge=0.5, le=16.0)
    totalBudgetHours: Optional[float] = Field(default=None, ge=1.0, le=3000.0)
    scopePlan: Optional[dict[str, Any]] = Field(default=None)
    createdAt: Optional[str] = None
    weeks: List[PlanWeekInput] = Field(..., min_length=1, max_length=24)


class SkillCanonicalizeRequest(BaseModel):
    rawSkills: List[Any] = Field(default_factory=list, max_length=100)
    targetSkills: List[Any] = Field(default_factory=list, max_length=100)
    targetRole: str = Field(default="", max_length=150)


class ResourceWeekTask(BaseModel):
    weekNumber: int = Field(..., ge=1, le=24)
    title: str = Field(..., min_length=1, max_length=300)
    focusSkills: List[Any] = Field(default_factory=list)
    difficulty: str = Field(default="Intermediate", max_length=60)
    learningObjectives: List[str] = Field(default_factory=list)


class ResourceBatchRequest(BaseModel):
    planId: Optional[str] = Field(default=None, max_length=120)
    targetRole: str = Field(..., min_length=1, max_length=150)
    existingSkills: List[Any] = Field(default_factory=list)
    tasks: List[ResourceWeekTask] = Field(..., min_length=1, max_length=24)
    hoursPerDay: Optional[float] = Field(default=None, ge=0.5, le=16.0)
    scopePlan: Optional[dict[str, Any]] = Field(default=None)
    bypassCache: bool = False


class SingleResourceRequest(BaseModel):
    planId: Optional[str] = Field(default=None, max_length=120)
    targetRole: str = Field(..., min_length=1, max_length=150)
    existingSkills: List[Any] = Field(default_factory=list)
    task: ResourceWeekTask
    hoursPerDay: Optional[float] = Field(default=None, ge=0.5, le=16.0)
    scopePlan: Optional[dict[str, Any]] = Field(default=None)
    bypassCache: bool = False


class SaveWeekResourcesRequest(BaseModel):
    resources: List[dict[str, Any]] = Field(..., min_length=1, max_length=10)


class ResourceStateUpdateRequest(BaseModel):
    completed: Optional[bool] = None
    selectedResourceIndex: Optional[int] = Field(default=None, ge=0, le=20)
    objectivesCompleted: Optional[List[bool]] = None


class HideKnownRequest(BaseModel):
    hideKnown: bool


class AddWeekSkillRequest(BaseModel):
    skillName: str = Field(..., min_length=1, max_length=120)
    questions: Optional[List[dict[str, Any]]] = None


class ProjectSubmitRequest(BaseModel):
    repoUrl: str = Field(..., min_length=10, max_length=500)


class QuizSubmitRequest(BaseModel):
    userAnswers: List[int] = Field(..., min_length=1, max_length=25)


class QuizRefreshRequest(BaseModel):
    questions: List[dict[str, Any]] = Field(..., min_length=1, max_length=25)


class ReviewIssueReportRequest(BaseModel):
    planId: str = Field(..., min_length=1, max_length=120)
    weekNumber: int = Field(..., ge=1, le=24)
    submissionId: Optional[str] = Field(default=None, max_length=120)
    explanation: str = Field(..., min_length=10, max_length=2000)
