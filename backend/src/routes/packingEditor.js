const router = require('express').Router();
const prisma = require('../prisma');
const { route } = require('../services/jpt');
const files = require('../services/jobFiles');
const editor = require('../services/packingEditor');
const { uploadLimiter } = require('../middleware/rateLimiter');

// Staff authentication is inherited from the B/L register router.
router.post('/:id/packing-editor/source', uploadLimiter, route(async (req, res) => {
  let stageMayCommit = false;
  try {
    if (req.is('multipart/form-data')) {
      await new Promise((resolve, reject) => files.uploadAny(req, res, error => error ? reject(error) : resolve()));
    }
    const result = await editor.preview(prisma, req.user, req.params.id, req.body, req.file, () => { stageMayCommit = true; });
    res.set('Cache-Control', 'private, no-store').json(result);
  } finally {
    // A negative lookup cannot prove rollback once the callback could commit.
    // Only unlink this request's Multer file when no callback reached that point.
    if (req.file && !stageMayCommit) await files.removeFile(req.file.filename);
  }
}));

router.put('/:id/packing-editor', route(async (req, res) => {
  let saved;
  try { saved = await editor.save(prisma, req.user, req.params.id, req.body); }
  catch (error) {
    if (error.editorSourceRetry === true && [404,409,410].includes(error.status)) {
      return res.set('Cache-Control', 'private, no-store').status(error.status).json({message:error.message,editorSourceRetry:true});
    }
    if (error.editorValidation === true && (error.status === 400 || error.status === 422)) {
      return res.set('Cache-Control', 'private, no-store').status(error.status).json({message:error.message,editorValidation:true});
    }
    throw error;
  }
  res.set('Cache-Control', 'private, no-store').json(saved);
}));

module.exports = router;
