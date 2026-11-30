import { randomUUID } from 'node:crypto'
import { ProjectStore } from './project-store.ts'
import { choice, id, ids, integer, object, text } from './contracts.ts'
import type { Input } from './contracts.ts'
import { planningSkills } from './presets.ts'
import type { AnalysisKind } from './presets.ts'

export class CompanyStore extends ProjectStore {
  companyOverview() {
    const roles = this.db.prepare(`SELECT r.*,c.executable,c.credential_env,c.version AS executor_version,c.probe
      FROM company_roles r LEFT JOIN company_connections c ON c.role_id=r.id AND c.adapter=r.adapter
      WHERE r.version=(SELECT max(version) FROM company_roles WHERE id=r.id) ORDER BY r.rowid`).all()
    const employees = this.db.prepare('SELECT * FROM company_employees ORDER BY rowid').all()
    const assignments = this.db.prepare(`SELECT a.project_id,a.employee_id,m.role_version,r.title,c.used
      FROM company_assignments a JOIN members m ON m.project_id=a.project_id AND m.id=a.member_id
      JOIN role_versions r ON r.project_id=m.project_id AND r.id=m.role_id AND r.version=m.role_version
      JOIN member_capacity c ON c.project_id=m.project_id AND c.id=m.id`).all()
    return {
      company:this.db.prepare('SELECT name,revision FROM company').get(),
      roles,employees,assignments,projects:this.listProjects(),
      skills:Object.entries(planningSkills).map(([id,s]) => ({id,title:s.title})),
    }
  }

  companyCommand(action: string, commandId: string, args: Input) {
    return this.command(action,[commandId],args,() => {
      switch (action) {
        case 'companyName': {
          const changed = this.db.prepare('UPDATE company SET name=?,revision=revision+1 WHERE id=1 AND revision=?')
            .run(text(args.name,'工作室名称',100),integer(args.expected,1,1000000))
          if (!changed.changes) throw new Error('工作室资料已更新，请刷新')
          return {saved:true}
        }
        case 'companyRole': {
          const key = id(args.id)
          const expected = integer(args.expected,0,1000000)
          const current = this.db.prepare('SELECT max(version) AS version FROM company_roles WHERE id=?').get(key)
          if (Number(current?.version ?? 0) !== expected) throw new Error('岗位预设已更新，请刷新')
          const skills = ids(args.skills ?? [])
          skills.forEach(skill => choice(skill,Object.keys(planningSkills)))
          this.db.prepare('INSERT INTO company_roles VALUES (?,?,?,?,?,?,?)').run(key,expected+1,text(args.title,'岗位名称',100),
            text(args.instructions,'职责',20000),choice(args.adapter,['opencode','dsh']),text(args.model,'模型',250),JSON.stringify(skills))
          return {id:key,version:expected+1}
        }
        case 'companyEmployee': {
          const key = id(args.id)
          const role = id(args.roleId)
          const expected = integer(args.expected,0,1000000)
          if (!this.db.prepare('SELECT 1 FROM company_roles WHERE id=?').get(role)) throw new Error('请选择工作室岗位')
          const employee = this.db.prepare('SELECT revision FROM company_employees WHERE id=?').get(key)
          if (Number(employee?.revision ?? 0) !== expected) throw new Error('员工档案已更新，请刷新')
          this.db.prepare(`INSERT INTO company_employees VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
            name=excluded.name,role_id=excluded.role_id,concurrency=excluded.concurrency,revision=excluded.revision`)
            .run(key,text(args.name,'员工姓名',100),role,integer(args.concurrency,1,8),expected+1)
          return {id:key}
        }
        case 'companyConnection': {
          const roleId = id(args.roleId)
          const adapter = choice(args.adapter,['opencode','dsh'])
          if (!this.db.prepare('SELECT 1 FROM company_roles WHERE id=? AND adapter=?').get(roleId,adapter)) throw new Error('岗位执行器不匹配')
          const settings = [text(args.executable,'执行器路径'),text(args.credentialEnv,'凭据变量名',80),
            text(args.version,'执行器版本',200),JSON.stringify(object(args.probe))]
          this.db.prepare(`INSERT INTO company_connections VALUES (?,?,?,?,?,?) ON CONFLICT(role_id,adapter)
            DO UPDATE SET executable=excluded.executable,credential_env=excluded.credential_env,version=excluded.version,probe=excluded.probe`)
            .run(roleId,adapter,...settings)
          this.db.prepare(`UPDATE executors SET executable=?,credential_env=?,version=?,probe=?
            WHERE (project_id,id) IN (SELECT project_id,local_executor FROM company_bindings WHERE role_id=? AND adapter=?)`)
            .run(...settings,roleId,adapter)
          return {saved:true}
        }
        case 'companyAssign': {
          const projectId = id(args.projectId)
          if (!this.getProject(projectId)) throw new Error('项目不存在')
          this.staffProject(projectId,args.employees)
          return {projectId}
        }
        default: throw new Error('未知的工作室操作')
      }
    })
  }

  protected staffProject(projectId: string, selections: unknown) {
    // Confirm the exact employee and role revisions shown in the dispatch form.
    if (!Array.isArray(selections) || !selections.length || selections.length > 100) throw new Error('请选择 1 至 100 位工作室员工')
    for (const selection of selections) {
      const spec = object(selection)
      const employeeId = id(spec.id)
      const employee = this.db.prepare('SELECT * FROM company_employees WHERE id=?').get(employeeId)
      if (!employee || employee.revision !== spec.revision) throw new Error('员工档案已变化，请刷新后重新选择')
      const role = this.db.prepare('SELECT * FROM company_roles WHERE id=? ORDER BY version DESC LIMIT 1').get(employee.role_id)
      if (!role || role.version !== spec.roleVersion) throw new Error('岗位版本已变化，请刷新后重新选择')
      if (this.db.prepare('SELECT 1 FROM company_assignments WHERE project_id=? AND employee_id=?').get(projectId,employeeId)) {
        throw new Error('员工已加入该项目')
      }
      let binding = this.db.prepare('SELECT * FROM company_bindings WHERE project_id=? AND role_id=? AND adapter=?')
        .get(projectId,role.id,role.adapter)
      if (!binding) {
        const connection = this.db.prepare('SELECT * FROM company_connections WHERE role_id=? AND adapter=?').get(role.id,role.adapter)
        const executor = randomUUID()
        // An empty version represents an unconnected slot. The scheduler only selects registered binaries.
        this.db.prepare('INSERT INTO executors VALUES (?,?,?,?,?,?,?)').run(projectId,executor,role.adapter,
          connection?.executable ?? '',connection?.credential_env ?? '',connection?.version ?? '',connection?.probe ?? '{}')
        binding = this.db.prepare('INSERT INTO company_bindings VALUES (?,?,?,?,?) RETURNING *')
          .get(projectId,role.id,role.adapter,randomUUID(),executor)!
      }
      this.db.prepare(`INSERT INTO role_versions VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(project_id,id,version) DO NOTHING`)
        .run(projectId,binding.local_role,role.version,role.title,role.instructions,binding.local_executor,role.model,role.skills)
      const memberId = randomUUID()
      this.db.prepare('INSERT INTO members VALUES (?,?,?,?,?,?)')
        .run(projectId,memberId,employee.name,binding.local_role,role.version,employee.concurrency)
      this.db.prepare('INSERT INTO company_assignments VALUES (?,?,?)').run(projectId,employeeId,memberId)
    }
  }
}

export function builtinSkillText(key: string) {
  const skill = planningSkills[choice(key,Object.keys(planningSkills) as AnalysisKind[])]
  return skill.title + '\n' + skill.instructions
}
