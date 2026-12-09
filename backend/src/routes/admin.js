const express=require('express');
const {z}=require('zod');
const pool=require('../config/db');
const {authenticate,authorize}=require('../middleware/auth');

const router=express.Router();
router.use(authenticate,authorize('admin'));

router.get('/dashboard',async(_req,res)=>{
 const [users]=await pool.execute(`SELECT role,status,COUNT(*) count FROM users GROUP BY role,status`);
 const [lots]=await pool.execute(`SELECT status,COUNT(*) count,SUM(estimated_weight_kg) weight FROM waste_lots GROUP BY status`);
 const [clusters]=await pool.execute(`SELECT status,COUNT(*) count FROM clusters GROUP BY status`);
 const [disputes]=await pool.execute(`SELECT status,COUNT(*) count FROM disputes GROUP BY status`);
 res.json({users,lots,clusters,disputes});
});

router.get('/recyclers',async(_req,res)=>{
 const [rows]=await pool.execute(`SELECT u.id,u.name,u.email,u.status,rp.*,u.created_at registration_at FROM users u JOIN recycler_profiles rp ON rp.user_id=u.id ORDER BY u.created_at DESC`);
 res.json(rows);
});

router.post('/recyclers/:id/verify',async(req,res,next)=>{
 try{
  const b=z.object({decision:z.enum(['verified','rejected']),notes:z.string().optional()}).parse(req.body);
  const conn=await pool.getConnection();
  try{
   await conn.beginTransaction();
   const [profiles]=await conn.execute('SELECT user_id FROM recycler_profiles WHERE id=? FOR UPDATE',[req.params.id]);
   if(!profiles[0])throw Object.assign(new Error('Recycler profile not found'),{status:404});
   if(b.decision==='verified'){
    const [documents]=await conn.execute(
     `SELECT id FROM recycler_documents WHERE recycler_profile_id=? AND review_status='approved' LIMIT 1`,
     [req.params.id]
    );
    if(!documents.length)throw Object.assign(new Error('Approve at least one authorisation document before verifying this recycler'),{status:409});
   }
   await conn.execute(`UPDATE recycler_profiles SET verification_status=?,verification_notes=?,verified_by=?,verified_at=CURRENT_TIMESTAMP WHERE id=?`,
    [b.decision,b.notes||null,req.user.sub,req.params.id]);
   await conn.execute(`INSERT INTO admin_actions (admin_id,action_type,target_type,target_id,notes) VALUES (?,'verification','recycler_profile',?,?)`,
    [req.user.sub,req.params.id,b.notes||null]);
   await conn.execute(
    `INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,'verification')`,
    [profiles[0].user_id,'Recycler verification updated',`Your recycler verification status is now ${b.decision}.`]
   );
   await conn.commit();
   req.app.get('io')?.to(`user:${profiles[0].user_id}`).emit('notification',{
    title:'Recycler verification updated',message:`Your recycler verification status is now ${b.decision}.`,type:'verification'
   });
  }catch(e){await conn.rollback();throw e;}finally{conn.release();}
  res.json({message:`Recycler ${b.decision}`});
 }catch(e){if(e?.issues)return res.status(400).json({message:e.issues[0].message});next(e);}
});

router.get('/recyclers/:id/documents',async(req,res)=>{
 const [rows]=await pool.execute(
  `SELECT id,document_type,file_url,review_status,created_at
   FROM recycler_documents WHERE recycler_profile_id=? ORDER BY created_at DESC`,
  [req.params.id]
 );
 res.json(rows);
});

router.post('/recyclers/:id/documents/:documentId/review',async(req,res,next)=>{
 try{
  const b=z.object({decision:z.enum(['approved','rejected'])}).parse(req.body);
  const conn=await pool.getConnection();
  try{
   await conn.beginTransaction();
   const [documents]=await conn.execute(
    'SELECT id FROM recycler_documents WHERE id=? AND recycler_profile_id=? FOR UPDATE',
    [req.params.documentId,req.params.id]
   );
   if(!documents[0])throw Object.assign(new Error('Recycler document not found'),{status:404});
   const [profiles]=await conn.execute('SELECT user_id FROM recycler_profiles WHERE id=?',[req.params.id]);
   await conn.execute(`UPDATE recycler_documents SET review_status=? WHERE id=?`,[b.decision,req.params.documentId]);
   await conn.execute(
    `INSERT INTO admin_actions (admin_id,action_type,target_type,target_id,notes)
     VALUES (?,'document_review','recycler_document',?,?)`,
    [req.user.sub,req.params.documentId,b.decision]
   );
   await conn.execute(
    `INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,'verification')`,
    [profiles[0].user_id,'Authorisation document reviewed',`Your submitted document was ${b.decision}.`]
   );
   await conn.commit();
  }catch(error){await conn.rollback();throw error;}finally{conn.release();}
  res.json({message:`Document ${b.decision}`});
 }catch(error){if(error?.issues)return res.status(400).json({message:error.issues[0].message});next(error);}
});

router.get('/users',async(_req,res)=>{
 const [rows]=await pool.execute(`SELECT id,name,email,phone,role,status,created_at FROM users ORDER BY created_at DESC`);
 res.json(rows);
});

router.post('/users/:id/status',async(req,res,next)=>{
 try{
  const b=z.object({status:z.enum(['active','suspended']),notes:z.string().optional()}).parse(req.body);
  const [result]=await pool.execute(`UPDATE users SET status=? WHERE id=? AND role<> 'admin'`,[b.status,req.params.id]);
  if(!result.affectedRows)return res.status(404).json({message:'Non-admin user not found'});
  await pool.execute(`INSERT INTO admin_actions (admin_id,action_type,target_type,target_id,notes) VALUES (?,'account_status','user',?,?)`,
   [req.user.sub,req.params.id,b.notes||null]);
  res.json({message:`Account ${b.status}`});
 }catch(e){if(e?.issues)return res.status(400).json({message:e.issues[0].message});next(e);}
});

router.get('/clusters',async(_req,res)=>{
 const [rows]=await pool.execute(`SELECT c.*,m.name material_name,
   (SELECT COUNT(*) FROM cluster_members WHERE cluster_id=c.id) member_count
  FROM clusters c
  JOIN (
    SELECT cm.cluster_id,MIN(l.material_id) material_id
    FROM cluster_members cm
    JOIN waste_lots l ON l.id=cm.lot_id
    GROUP BY cm.cluster_id
  ) cluster_material ON cluster_material.cluster_id=c.id
  JOIN materials m ON m.id=cluster_material.material_id
  ORDER BY c.created_at DESC`);
 res.json(rows);
});

router.get('/weight-discrepancies',async(_req,res)=>{
 const [rows]=await pool.execute(
  `SELECT wr.id weight_record_id,wr.pickup_id,wr.lot_id,wr.weight_kg recycler_weight_kg,
          wr.difference_kg,wr.difference_percent,wr.review_status,wr.review_notes,wr.recorded_at,
          cwr.weight_kg collector_weight_kg,c.id cluster_id,m.name material_name,
          l.estimated_weight_kg collector_estimated_weight_kg,cu.id collector_id,cu.name collector_name,
          rp.business_name recycler_business_name
   FROM weight_records wr
   JOIN pickups p ON p.id=wr.pickup_id JOIN clusters c ON c.id=p.cluster_id
  JOIN waste_lots l ON l.id=wr.lot_id
  JOIN materials m ON m.id=l.material_id
   JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
   JOIN users cu ON cu.id=l.collector_id
   LEFT JOIN weight_records cwr ON cwr.pickup_id=wr.pickup_id AND cwr.lot_id <=> wr.lot_id AND cwr.side='collector'
   WHERE wr.side='recycler' AND wr.review_status IN ('pending','rejected')
   ORDER BY wr.recorded_at DESC`
 );
 res.json(rows);
});

router.post('/weight-records/:id/review',async(req,res,next)=>{
 const conn=await pool.getConnection();
 try{
  const body=z.object({
   decision:z.enum(['approved','rejected']),
   notes:z.string().trim().min(8).max(2000)
  }).parse(req.body);
  await conn.beginTransaction();
  const [records]=await conn.execute(
   `SELECT wr.id,wr.pickup_id,wr.lot_id,wr.review_status,p.recycler_profile_id,rp.user_id recycler_user_id,
           l.collector_id
    FROM weight_records wr JOIN pickups p ON p.id=wr.pickup_id
    JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
    LEFT JOIN waste_lots l ON l.id=wr.lot_id
    WHERE wr.id=? AND wr.side='recycler' FOR UPDATE`,
   [req.params.id]
  );
  const record=records[0];
  if(!record)throw Object.assign(new Error('Recycler weight record not found'),{status:404});
  if(!['pending','rejected'].includes(record.review_status)){
   throw Object.assign(new Error('This weight discrepancy cannot be reviewed in its current state'),{status:409});
  }
  await conn.execute(
   `UPDATE weight_records SET review_status=?,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP,review_notes=? WHERE id=?`,
   [body.decision,req.user.sub,body.notes,record.id]
  );
  const [[discrepancy]]=await conn.execute(
   `SELECT MAX(review_status IN ('pending','rejected')) unresolved,
           MAX(difference_percent) max_difference
    FROM weight_records WHERE pickup_id=? AND side='recycler'`,
   [record.pickup_id]
  );
  await conn.execute(
   `UPDATE pickups SET discrepancy_flag=?,discrepancy_percent=? WHERE id=?`,
   [discrepancy.unresolved,discrepancy.max_difference,record.pickup_id]
  );
  await conn.execute(
   `INSERT INTO admin_actions (admin_id,action_type,target_type,target_id,notes)
    VALUES (?,'weight_discrepancy_review','weight_record',?,?)`,
   [req.user.sub,record.id,`${body.decision}: ${body.notes}`]
  );
  const recipients=[record.collector_id,record.recycler_user_id].filter(Boolean);
  for(const userId of new Set(recipients)){
   await conn.execute(
    `INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,'weight')`,
    [userId,'Weight discrepancy reviewed',`The weight discrepancy was ${body.decision}. ${body.notes}`]
   );
  }
  await conn.commit();
  for(const userId of new Set(recipients)){
   req.app.get('io')?.to(`user:${userId}`).emit('notification',{
    title:'Weight discrepancy reviewed',message:`The weight discrepancy was ${body.decision}. ${body.notes}`,type:'weight'
   });
  }
  res.json({message:`Weight discrepancy ${body.decision}`,reviewStatus:body.decision});
 }catch(error){
  await conn.rollback();
  if(error?.issues)return res.status(400).json({message:error.issues[0].message});
  next(error);
 }finally{conn.release();}
});

router.get('/transactions',async(_req,res)=>{
 const [rows]=await pool.execute(
  `SELECT t.*,p.status pickup_status,p.cluster_id,m.id material_id,m.name material_name,
          t.lot_id,l.collector_id,cu.name collector_name,rp.business_name recycler_business_name,
          py.id payment_id,COALESCE(py.status,'Not initiated') payment_status,py.provider payment_provider
   FROM transactions t JOIN pickups p ON p.id=t.pickup_id
   JOIN clusters c ON c.id=p.cluster_id
  LEFT JOIN waste_lots l ON l.id=t.lot_id
  JOIN materials m ON m.id=COALESCE(l.material_id,c.material_id)
   JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
  LEFT JOIN users cu ON cu.id=l.collector_id
   LEFT JOIN payments py ON py.transaction_id=t.id ORDER BY t.created_at DESC`
 );
 res.json(rows);
});

router.get('/disputes',async(_req,res)=>{
 const [rows]=await pool.execute(`SELECT d.*,u.name raised_by_name,t.final_payable FROM disputes d JOIN users u ON u.id=d.raised_by JOIN transactions t ON t.id=d.transaction_id ORDER BY d.created_at DESC`);
 res.json(rows);
});

router.post('/disputes/:id/resolve',async(req,res,next)=>{
 try{
  const b=z.object({status:z.enum(['resolved','rejected']),resolutionNotes:z.string().min(5)}).parse(req.body);
  const conn=await pool.getConnection();
  try{
   await conn.beginTransaction();
   const [disputes]=await conn.execute(
    `SELECT d.id,d.raised_by,d.status FROM disputes d WHERE d.id=? FOR UPDATE`,
    [req.params.id]
   );
   if(!disputes[0])throw Object.assign(new Error('Dispute not found'),{status:404});
   if(!['open','under_review'].includes(disputes[0].status))throw Object.assign(new Error('This dispute has already been resolved'),{status:409});
   await conn.execute(`UPDATE disputes SET status=?,resolution_notes=?,resolved_by=?,resolved_at=CURRENT_TIMESTAMP WHERE id=?`,
    [b.status,b.resolutionNotes,req.user.sub,req.params.id]);
   await conn.execute(`INSERT INTO admin_actions (admin_id,action_type,target_type,target_id,notes) VALUES (?,'dispute_resolution','dispute',?,?)`,
    [req.user.sub,req.params.id,b.resolutionNotes]);
   await conn.execute(
    `INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,'dispute')`,
    [disputes[0].raised_by,'Dispute updated',`Your dispute has been ${b.status}.`]
   );
   await conn.commit();
   req.app.get('io')?.to(`user:${disputes[0].raised_by}`).emit('notification',{
    title:'Dispute updated',message:`Your dispute has been ${b.status}.`,type:'dispute'
   });
  }catch(error){await conn.rollback();throw error;}finally{conn.release();}
  res.json({message:`Dispute ${b.status}`});
 }catch(e){if(e?.issues)return res.status(400).json({message:e.issues[0].message});next(e);}
});

module.exports=router;
