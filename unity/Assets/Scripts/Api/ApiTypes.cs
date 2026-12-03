using System.Collections.Generic;
using Newtonsoft.Json;

namespace CaseClosed.Api
{
    public abstract class ApiResponse
    {
        [JsonProperty("v", Required = Required.Always)] public int V;
    }

    public sealed class LocText
    {
        [JsonProperty("key", Required = Required.Always)] public string Key;
        [JsonProperty("params")] public Dictionary<string, object> Params;
    }

    public sealed class CaseMethod
    {
        [JsonProperty("room", Required = Required.Always)] public string Room;
        [JsonProperty("slot", Required = Required.Always)] public string Slot;
    }

    public sealed class ApiErrorDetail
    {
        [JsonProperty("code", Required = Required.Always)] public string Code;
        [JsonProperty("message", Required = Required.Always)] public string Message;
    }

    public sealed class ApiErrorResponse : ApiResponse
    {
        [JsonProperty("error", Required = Required.Always)] public ApiErrorDetail Error;
    }

    public sealed class SuspectLook
    {
        [JsonProperty("skin", Required = Required.Always)] public string Skin;
        [JsonProperty("hair", Required = Required.Always)] public string Hair;
        [JsonProperty("style", Required = Required.Always)] public int Style;
        [JsonProperty("shirt", Required = Required.Always)] public string Shirt;
        [JsonProperty("acc", Required = Required.Always)] public int Acc;
    }

    public sealed class PublicSuspect
    {
        [JsonProperty("id", Required = Required.Always)] public string Id;
        [JsonProperty("name", Required = Required.Always)] public string Name;
        [JsonProperty("look", Required = Required.Always)] public SuspectLook Look;
    }

    public sealed class PublicRoom
    {
        [JsonProperty("id", Required = Required.Always)] public string Id;
        [JsonProperty("name", Required = Required.Always)] public LocText Name;
    }

    public sealed class PublicTwist
    {
        [JsonProperty("id", Required = Required.Always)] public string Id;
        [JsonProperty("name", Required = Required.Always)] public LocText Name;
        [JsonProperty("description", Required = Required.Always)] public LocText Description;
        [JsonProperty("suspectCount", Required = Required.Always)] public int SuspectCount;
        [JsonProperty("culpritCount", Required = Required.Always)] public int CulpritCount;
        [JsonProperty("timeAttack", Required = Required.Always)] public bool TimeAttack;
        [JsonProperty("timeLimitSec", Required = Required.AllowNull)] public int? TimeLimitSec;
        [JsonProperty("scoreMultiplier", Required = Required.Always)] public double ScoreMultiplier;
    }

    public sealed class PublicTheme
    {
        [JsonProperty("id", Required = Required.Always)] public string Id;
        [JsonProperty("title", Required = Required.Always)] public LocText Title;
        [JsonProperty("brief", Required = Required.Always)] public LocText Brief;
        [JsonProperty("verb", Required = Required.Always)] public LocText Verb;
        [JsonProperty("placeLabel", Required = Required.Always)] public LocText PlaceLabel;
    }

    public sealed class PublicSceneObject
    {
        [JsonProperty("id", Required = Required.Always)] public string Id;
        [JsonProperty("objectId", Required = Required.Always)] public string ObjectId;
        [JsonProperty("label", Required = Required.Always)] public LocText Label;
        [JsonProperty("inspected", Required = Required.Always)] public bool Inspected;
        [JsonProperty("foundEvidenceId", Required = Required.AllowNull)] public string FoundEvidenceId;
    }

    public sealed class PublicEvidence
    {
        [JsonProperty("id", Required = Required.Always)] public string Id;
        [JsonProperty("kind", Required = Required.Always)] public string Kind;
        [JsonProperty("objectId", Required = Required.Always)] public string ObjectId;
        [JsonProperty("name", Required = Required.Always)] public LocText Name;
        [JsonProperty("foundText", Required = Required.Always)] public LocText FoundText;
        [JsonProperty("location", Required = Required.AllowNull)] public CaseMethod Location;
    }

    public sealed class PublicStatement
    {
        [JsonProperty("id", Required = Required.Always)] public string Id;
        [JsonProperty("suspectId", Required = Required.Always)] public string SuspectId;
        [JsonProperty("subjectId", Required = Required.Always)] public string SubjectId;
        [JsonProperty("claim", Required = Required.Always)] public string Claim;
        [JsonProperty("text", Required = Required.Always)] public LocText Text;
        [JsonProperty("isBonus", Required = Required.Always)] public bool IsBonus;
        [JsonProperty("refuted", Required = Required.Always)] public bool Refuted;
    }

    public sealed class PublicCase
    {
        [JsonProperty("date", Required = Required.Always)] public string Date;
        [JsonProperty("caseNo", Required = Required.Always)] public int CaseNo;
        [JsonProperty("venue")] public string Venue;
        [JsonProperty("subredditName", Required = Required.Always)] public string SubredditName;
        [JsonProperty("twist", Required = Required.Always)] public PublicTwist Twist;
        [JsonProperty("theme", Required = Required.Always)] public PublicTheme Theme;
        [JsonProperty("suspects", Required = Required.Always)] public PublicSuspect[] Suspects;
        [JsonProperty("rooms", Required = Required.Always)] public PublicRoom[] Rooms;
        [JsonProperty("slots", Required = Required.Always)] public string[] Slots;
        [JsonProperty("sceneObjects", Required = Required.Always)] public PublicSceneObject[] SceneObjects;
    }

    public sealed class UserProfile
    {
        [JsonProperty("name", Required = Required.Always)] public string Name;
        [JsonProperty("snoovatarUrl", Required = Required.AllowNull)] public string SnoovatarUrl;
        [JsonProperty("streak", Required = Required.Always)] public int Streak;
        [JsonProperty("bestStreak", Required = Required.Always)] public int BestStreak;
        [JsonProperty("solvedCount", Required = Required.Always)] public int SolvedCount;
        [JsonProperty("perfectCount", Required = Required.Always)] public int PerfectCount;
        [JsonProperty("rank", Required = Required.Always)] public string Rank;
        [JsonProperty("lang", Required = Required.Always)] public string Lang;
        [JsonProperty("flairOptIn", Required = Required.Always)] public bool FlairOptIn;
        [JsonProperty("hasPlayedBefore", Required = Required.Always)] public bool HasPlayedBefore;
    }

    public sealed class AccusationAttempt
    {
        [JsonProperty("culpritIds", Required = Required.Always)] public string[] CulpritIds;
        [JsonProperty("method", Required = Required.AllowNull)] public CaseMethod Method;
        [JsonProperty("keyEvidenceId", Required = Required.AllowNull)] public string KeyEvidenceId;
    }

    public sealed class ScoreBreakdown
    {
        [JsonProperty("base", Required = Required.Always)] public int Base;
        [JsonProperty("wrongAccusations", Required = Required.Always)] public int WrongAccusations;
        [JsonProperty("wrongAccusationPenalty", Required = Required.Always)] public int WrongAccusationPenalty;
        [JsonProperty("correctRefutes", Required = Required.Always)] public int CorrectRefutes;
        [JsonProperty("correctRefuteBonus", Required = Required.Always)] public int CorrectRefuteBonus;
        [JsonProperty("wrongRefutes", Required = Required.Always)] public int WrongRefutes;
        [JsonProperty("wrongRefutePenalty", Required = Required.Always)] public int WrongRefutePenalty;
        [JsonProperty("perfectBonus", Required = Required.Always)] public int PerfectBonus;
        [JsonProperty("timeBonus", Required = Required.Always)] public int TimeBonus;
        [JsonProperty("multiplier", Required = Required.Always)] public double Multiplier;
    }

    public sealed class CaseReveal
    {
        [JsonProperty("culpritIds", Required = Required.Always)] public string[] CulpritIds;
        [JsonProperty("method", Required = Required.Always)] public CaseMethod Method;
        [JsonProperty("keyEvidenceIds", Required = Required.Always)] public string[] KeyEvidenceIds;
        [JsonProperty("fakeEvidenceIds", Required = Required.Always)] public string[] FakeEvidenceIds;
        [JsonProperty("explanations", Required = Required.Always)] public LocText[] Explanations;
    }

    public sealed class SuspectAccuseStat
    {
        [JsonProperty("suspectId", Required = Required.Always)] public string SuspectId;
        [JsonProperty("count", Required = Required.Always)] public int Count;
        [JsonProperty("percentage", Required = Required.Always)] public int Percentage;
    }

    public sealed class CommunityStats
    {
        [JsonProperty("played", Required = Required.Always)] public int Played;
        [JsonProperty("finished", Required = Required.Always)] public int Finished;
        [JsonProperty("solvedRate", Required = Required.Always)] public int SolvedRate;
        [JsonProperty("perfectCount", Required = Required.Always)] public int PerfectCount;
        [JsonProperty("accuseDistribution", Required = Required.Always)] public SuspectAccuseStat[] AccuseDistribution;
    }

    public sealed class CaseResult
    {
        [JsonProperty("outcome", Required = Required.Always)] public string Outcome;
        [JsonProperty("score", Required = Required.Always)] public int Score;
        [JsonProperty("scoreBreakdown", Required = Required.Always)] public ScoreBreakdown ScoreBreakdown;
        [JsonProperty("elapsedSec", Required = Required.Always)] public int ElapsedSec;
        [JsonProperty("flaggedFast", Required = Required.Always)] public bool FlaggedFast;
        [JsonProperty("rankInSub", Required = Required.AllowNull)] public int? RankInSub;
        [JsonProperty("reveal", Required = Required.Always)] public CaseReveal Reveal;
        [JsonProperty("communityStats", Required = Required.Always)] public CommunityStats CommunityStats;
        [JsonProperty("streak", Required = Required.Always)] public int Streak;
        [JsonProperty("rank", Required = Required.Always)] public string Rank;
        [JsonProperty("phantomClue", Required = Required.AllowNull)] public LocText PhantomClue;
    }

    public sealed class SessionState
    {
        [JsonProperty("startedAt", Required = Required.Always)] public long StartedAt;
        [JsonProperty("elapsedSec", Required = Required.Always)] public int ElapsedSec;
        [JsonProperty("credibility", Required = Required.Always)] public int Credibility;
        [JsonProperty("maxCredibility", Required = Required.Always)] public int MaxCredibility;
        [JsonProperty("triesLeft", Required = Required.Always)] public int TriesLeft;
        [JsonProperty("maxTries", Required = Required.Always)] public int MaxTries;
        [JsonProperty("inspectedObjectIds", Required = Required.Always)] public string[] InspectedObjectIds;
        [JsonProperty("evidence", Required = Required.Always)] public PublicEvidence[] Evidence;
        [JsonProperty("askedSuspectIds", Required = Required.Always)] public string[] AskedSuspectIds;
        [JsonProperty("statements", Required = Required.Always)] public PublicStatement[] Statements;
        [JsonProperty("refutedStatementIds", Required = Required.Always)] public string[] RefutedStatementIds;
        [JsonProperty("wrongAccusations", Required = Required.Always)] public AccusationAttempt[] WrongAccusations;
        [JsonProperty("done", Required = Required.Always)] public bool Done;
        [JsonProperty("shared", Required = Required.Always)] public bool Shared;
        [JsonProperty("result", Required = Required.AllowNull)] public CaseResult Result;
    }

    public sealed class InitResponse : ApiResponse
    {
        [JsonProperty("user", Required = Required.Always)] public UserProfile User;
        [JsonProperty("case", Required = Required.Always)] public PublicCase Case;
        [JsonProperty("session", Required = Required.Always)] public SessionState Session;
    }

    public sealed class SettingsRequest
    {
        [JsonProperty("lang", Required = Required.AllowNull)] public string Lang;
        [JsonProperty("flairOptIn", Required = Required.AllowNull)] public bool? FlairOptIn;
    }

    public sealed class SettingsResponse : ApiResponse
    {
        [JsonProperty("ok", Required = Required.Always)] public bool Ok;
        [JsonProperty("lang", Required = Required.Always)] public string Lang;
        [JsonProperty("flairOptIn", Required = Required.Always)] public bool FlairOptIn;
    }

    public sealed class InspectRequest
    {
        [JsonProperty("objectId", Required = Required.Always)] public string ObjectId;
    }

    public sealed class InspectResponse : ApiResponse
    {
        [JsonProperty("objectId", Required = Required.Always)] public string ObjectId;
        [JsonProperty("alreadyInspected", Required = Required.Always)] public bool AlreadyInspected;
        [JsonProperty("evidence", Required = Required.AllowNull)] public PublicEvidence Evidence;
        [JsonProperty("text", Required = Required.Always)] public LocText Text;
    }

    public sealed class AskRequest
    {
        [JsonProperty("suspectId", Required = Required.Always)] public string SuspectId;
    }

    public sealed class AskResponse : ApiResponse
    {
        [JsonProperty("suspectId", Required = Required.Always)] public string SuspectId;
        [JsonProperty("statements", Required = Required.Always)] public PublicStatement[] Statements;
    }

    public sealed class RefuteRequest
    {
        [JsonProperty("statementId", Required = Required.Always)] public string StatementId;
        [JsonProperty("evidenceId", Required = Required.Always)] public string EvidenceId;
    }

    public sealed class RefuteResponse : ApiResponse
    {
        [JsonProperty("correct", Required = Required.Always)] public bool Correct;
        [JsonProperty("newStatement", Required = Required.AllowNull)] public PublicStatement NewStatement;
        [JsonProperty("credibility", Required = Required.Always)] public int Credibility;
        [JsonProperty("feedback", Required = Required.Always)] public LocText Feedback;
    }

    public sealed class AccuseRequest
    {
        [JsonProperty("culpritIds", Required = Required.Always)] public string[] CulpritIds;
        [JsonProperty("method", Required = Required.AllowNull)] public CaseMethod Method;
        [JsonProperty("keyEvidenceId", Required = Required.AllowNull)] public string KeyEvidenceId;
    }

    public sealed class AccuseResponse : ApiResponse
    {
        [JsonProperty("correct", Required = Required.Always)] public bool Correct;
        [JsonProperty("perfect", Required = Required.Always)] public bool Perfect;
        [JsonProperty("triesLeft", Required = Required.Always)] public int TriesLeft;
        [JsonProperty("result", Required = Required.AllowNull)] public CaseResult Result;
    }

    public sealed class ShareResponse : ApiResponse
    {
        [JsonProperty("commentId", Required = Required.Always)] public string CommentId;
        [JsonProperty("commentUrl", Required = Required.Always)] public string CommentUrl;
    }

    public sealed class LeaderboardQuery
    {
        [JsonProperty("scope", Required = Required.Always)] public string Scope;
    }

    public sealed class LeaderboardEntry
    {
        [JsonProperty("rank", Required = Required.Always)] public int Rank;
        [JsonProperty("username", Required = Required.Always)] public string Username;
        [JsonProperty("score", Required = Required.Always)] public int Score;
        [JsonProperty("elapsedSec", Required = Required.AllowNull)] public int? ElapsedSec;
        [JsonProperty("playerRank", Required = Required.Always)] public string PlayerRank;
        [JsonProperty("streak", Required = Required.Always)] public int Streak;
        [JsonProperty("isCurrentUser", Required = Required.Always)] public bool IsCurrentUser;
    }

    public sealed class LeaderboardResponse : ApiResponse
    {
        [JsonProperty("scope", Required = Required.Always)] public string Scope;
        [JsonProperty("periodKey", Required = Required.Always)] public string PeriodKey;
        [JsonProperty("top", Required = Required.Always)] public LeaderboardEntry[] Top;
        [JsonProperty("me", Required = Required.AllowNull)] public LeaderboardEntry Me;
    }

    public sealed class ShareRequest { }
}
