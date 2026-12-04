export type Research = {
  id: string;
  follower_id: string;
  current_company: string | null;
  current_role: string | null;
  investment_firm: string | null;
  portfolio: unknown;
  personal_website: string | null;
  linkedin_url: string | null;
  notable_work: string | null;
  recent_activity: string | null;
  sources: unknown;
};

export type Outreach = {
  id: string;
  follower_id: string;
  status: "none" | "planned" | "contacted" | "responded";
  notes: string | null;
  contacted_at: string | null;
};

export type Follower = {
  x_id: string;
  username: string;
  name: string | null;
  bio: string | null;
  profile_image_url: string | null;
  verified: boolean | null;
  verified_type: string | null;
  followers_count: number | null;
  following_count: number | null;
  tweet_count: number | null;
  listed_count: number | null;
  account_created_at: string | null;
  website: string | null;
  location: string | null;
  filter_status: "pending" | "passed" | "rejected";
  research: Research | null;
  outreach: Outreach | null;
};

export type AnalysisRow = {
  id: string;
  follower_id: string;
  category: string;
  confidence: number | null;
  summary: string | null;
  why_they_matter: string | null;
  why_reach_out: string | null;
  worth_researching: boolean;
  relevance_score: number | null;
  credibility_score: number | null;
  reachability_score: number | null;
  signal_score: number | null;
  model: string | null;
  followers: Follower | null;
};
