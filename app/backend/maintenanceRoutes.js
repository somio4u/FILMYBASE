// The explicit buttons behind what used to happen by itself when a project page was opened (Phase 2.6, R1).
// Every route here is a POST (so the cross-site-request guard applies) behind a login check, and each AI step is a function
// handed in by server.js, so a test can prove exactly when the AI is, and is not, started.
import { describeMaintenance } from "./aiMovieMaintenance.js";

export function registerMaintenanceRoutes(app, db, deps) {
  const { requireRole, requireLogin, userOwnsSceneList, stuckMs, reviveStuckBeats, startDialogueBriefs, startSceneCards, startScreenplayWriting, startBreakdownBackfill, markFillStarted = () => {} } = deps;

  // Free repair, no AI: abandoned beats go back to "not started". Never starts any writing.
  app.post("/api/ai-movie/projects/:id/repair-stuck-beats", requireRole("admin"), async (req, res) => {
    const row = (await db.query("SELECT id, backfill FROM ai_movie_projects WHERE id = $1", [req.params.id])).rows[0];
    if (!row) { res.status(404).json({ error: "Project not found." }); return; }
    if (!Array.isArray(row.backfill?.screenplayBeats)) { res.json({ revived: 0 }); return; }
    const { revived } = await reviveStuckBeats(row.id, row.backfill.screenplayBeats);
    res.json({ revived: revived ? 1 : 0 });
  });

  // The paid catch-up work: scene cards, character dialogue notes and (only if asked) picking screenplay writing back up.
  // Each step keeps its own "already running" and cooldown guards. The work runs in the background.
  app.post("/api/ai-movie/projects/:id/fill-missing-details", requireRole("admin"), async (req, res) => {
    const row = (await db.query("SELECT * FROM ai_movie_projects WHERE id = $1", [req.params.id])).rows[0];
    if (!row) { res.status(404).json({ error: "Project not found." }); return; }
    const maintenance = describeMaintenance(row, { stuckMs });
    const started = [];
    markFillStarted(row.id);
    if (req.body?.resumeWriting === true && Array.isArray(row.backfill?.screenplayBeats)) { startScreenplayWriting(row.id); started.push("screenplayBeats"); }
    if (!row.screenplay_only) {
      if (maintenance.missingDialogueBriefs) { startDialogueBriefs(row.id, row.pasted_text, row.backfill); started.push("dialogueBriefs"); }
      if (maintenance.missingSceneCards) { startSceneCards(row.id, row.backfill); started.push("sceneCards"); }
    }
    res.json({ started, nothingToDo: started.length === 0 });
  });

  // Fills cast tiers / episode numbers with the AI. Needs login and access to the project.
  app.post("/api/script-breakdown/:id/auto-backfill", requireLogin, async (req, res) => {
    const breakdownRow = (await db.query("SELECT * FROM script_breakdowns WHERE id = $1", [req.params.id])).rows[0];
    if (!breakdownRow) { res.status(404).json({ error: "Script breakdown not found." }); return; }
    if (!(await userOwnsSceneList(req.user, breakdownRow.scene_list_id))) { res.status(403).json({ error: "You don't have access to this project." }); return; }
    const sceneListRow = (await db.query("SELECT * FROM scene_lists WHERE id = $1", [breakdownRow.scene_list_id])).rows[0];
    if (!sceneListRow) { res.status(404).json({ error: "Scene list not found." }); return; }
    res.json({ autoBackfillStatus: startBreakdownBackfill(sceneListRow, breakdownRow) });
  });
}
