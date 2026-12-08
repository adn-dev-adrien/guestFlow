/**
 * The Studio's generic routes (specs/guest-app/guest-app-studio-subject-interface.md §4.3), admin only like the rest of the Studio: the subjects list, a screen with its values, its
 * save, its preview model, an action, and a composite field's operation. Thin: everything is the engine's; a refusal the engine raises is answered with its status and body.
 */

const { StudioError } = require('../studio/util');

function buildStudioSubjectsController({ engine }) {
  const wrap = (work, { status = 200 } = {}) => async (req, res, next) => {
    try {
      const body = await work(req);
      return res.status(status).json(body);
    } catch (error) {
      if (error instanceof StudioError) return res.status(error.status).json(error.body);
      return next(error);
    }
  };

  const at = (req) => [req.params.type, req.params.id];
  const bodyOf = (req) => (req.body && typeof req.body === 'object' ? req.body : {});

  return {
    list: wrap(() => engine.listSubjects()),
    screen: wrap((req) => engine.screen(...at(req), req.params.screen, { req })),
    save: wrap((req) => engine.save(...at(req), req.params.screen, bodyOf(req).values, { req })),
    preview: wrap((req) => engine.preview(...at(req), req.params.screen, {
      values: bodyOf(req).values, lang: bodyOf(req).lang, focus: bodyOf(req).focus, req,
    })),
    action: wrap((req) => engine.action(...at(req), req.params.screen, req.params.action, { body: bodyOf(req), req })),
    op: wrap((req) => engine.op(...at(req), req.params.field, req.params.op, { body: bodyOf(req), req })),
  };
}

module.exports = { buildStudioSubjectsController };
