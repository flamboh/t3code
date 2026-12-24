# Skills and instructions

**Settings → Skills** is one place for the skills and instructions your agents use. Edit them there,
install new ones, and keep every computer you use the same.

Your library is the `~/.agents/skills` folder on one computer. T3 Code links each skill for agents
that read their own folder, such as Claude. You and your agents can also edit the files directly:
T3 Code picks up the change and keeps the earlier version.

## Skills

- **Add** makes a new skill or installs skills from a GitHub repository, a Git URL or a folder. It
  marks skills that contain scripts and never replaces one of yours unless you tick it.
- **History** keeps up to 50 versions of each skill. Restore one, or bring back a deleted skill from
  **Recently deleted**.
- **Update** fetches a skill again from where you installed it. If you edited it, T3 Code asks first.
- Skills that live only in one agent's folder are listed under **Not in your library**. Add one to
  share it with your other agents and computers.
- **Uses** counts how often agents loaded a skill in T3 Code threads. Use it with the word count to
  find skills you can drop.

If two copies of a skill share a name, some agents may load neither. The skill's page shows this and
lets you keep one.

## Instructions

Write the shared instructions once. You can add text for one agent or for one computer; it goes
after the shared text. T3 Code doesn't touch an agent's instructions file until you choose
**Use the shared text** for it, and turning that off puts your earlier file back.

## Several computers

Pick one computer as the **home computer**. An always-on one works best. Then add the others under
**Sync**, one at a time or all together. Before a computer syncs for the first time, you see what will be added, what will be
replaced and which skills contain scripts.

- Adding a computer links it to the home computer with full access, because skills can contain
  scripts that agents run.
- You can edit from any device. A change goes to the home computer, then to the others. Computers
  that are asleep catch up when they wake.
- If a skill is edited in two places before they sync, the home computer's version wins. The other
  one goes to **History**, and T3 Code tells you, so you can switch to it.
- If a skill is deleted in one place and edited in another, the edited skill stays.
- Replaced copies stay in **Recently deleted** on that computer.
- A computer can leave at any time and keeps its skills. You can also make another computer the home
  computer; computers that are offline then need linking to the new one.

The mobile app doesn't have this page yet.
