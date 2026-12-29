# Contributing

Bug reports, test results from real hardware and pull requests are welcome, in English or German.

**Most helpful right now:** reports from real layouts. Say which command station, which firmware, what you did and what happened.

## Rules for code

- Read [VERTRAG.md](VERTRAG.md) first. It is the binding contract between hub, track service and modules (in German).
- Python 3.11 or newer, standard library only. HTML, CSS and JavaScript without frameworks. The track planner in `gleisplan/planer` is the exception (TypeScript and React).
- Names in the code and the user interface are German; the planner is English.
- Nothing is loaded from the internet at run time.
- Never guess the state of the layout. Unknown stays unknown, and STOP only counts once the track has confirmed it.
- Every change comes with a test that fails without it. Run everything with `./test.sh`. That needs Node.js 22 or newer, and once `npm ci` in `gleisplan/planer`.

## Do not submit

- code under GPL or another copyleft licence, or code you did not write
- firmware, manuals, icons or images from manufacturers
- passwords, addresses or recordings with personal data

## Licence of contributions

The project is offered under a noncommercial licence, and commercial licences are sold separately. By opening a pull request you confirm that the contribution is your own work, and you allow the author to use, change and license it under both, without payment. You keep your copyright.
