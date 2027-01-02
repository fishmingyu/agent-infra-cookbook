<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/banner-dark.svg">
    <img alt="Agent Infra Cookbook" src="docs/assets/readme/banner-light.svg" width="480">
  </picture>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>

<p align="center">
  想弄懂智能体（Agent）是怎么工作的，就亲手写一个：只用 Python 标准库，把它的运行时一层一层搭起来。
</p>

<p align="center">
  <a href="https://fishmingyu.github.io/agent-infra-cookbook/zh/"><img alt="阅读 The Agent Lab" src="docs/assets/readme/badge-agent-lab.svg" height="28"></a>
  &nbsp;
  <a href="https://discord.com/invite/AtrukE7Jpx"><img alt="加入 Discord" src="docs/assets/readme/badge-discord.svg" height="28"></a>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#the-agent-lab">The Agent Lab 课程</a> ·
  <a href="#各阶段的章节">章节</a> ·
  <a href="#代码结构">代码结构</a> ·
  <a href="#社区">社区</a>
</p>

<p align="center">
  <a href="https://fishmingyu.github.io/agent-infra-cookbook/zh/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/lab-home-dark.webp">
      <img alt="The Agent Lab 首页：标出各个部件的运行时地图，以及课程的十三个阶段" src="docs/assets/readme/lab-home-light.webp" width="880">
    </picture>
  </a>
</p>

这本 cookbook 带你从零实现 Agent 背后的基础设施，每章加一层。先用 HTTP 调通模型接口，再加上流式输出、工具和 Agent 循环；然后是会话与上下文压缩、沙箱、子 Agent 和 MCP；再往上，是重启后能接着跑的任务，以及能改进自身提示词和代码的 Agent。每一章都有文档、测试和可以直接运行的示例。`agent` 包不依赖任何第三方库，也不用模型厂商的 SDK：从你的提示词到模型，中间的每一行代码你都能读到。

## 快速开始

需要 Python 3.10 或更高版本，以及 [uv](https://docs.astral.sh/uv/getting-started/installation/)。用 Windows 的话，请在 [WSL](https://learn.microsoft.com/windows/wsl/install) 里操作：有些示例，比如要执行 shell 命令的，只能在 Linux 或 macOS 上运行。

```bash
git clone https://github.com/fishmingyu/agent-infra-cookbook.git
cd agent-infra-cookbook
uv sync
uv run python -m examples.04_agent_loop --offline
```

这个示例里，模型的回复是预先写好的，它调用的 Python 工具则会真正执行：经过三次模型请求，得出 `(2 + 3) + (4 + 5) = 14.`，全程不需要 API key。没装 uv 的话，在自己的 Python 环境里运行 `python3 -m examples.04_agent_loop --offline` 也一样。

想先自己动手写一个，可以照着[一个文件写出 Agent](docs/one-file-agent.md) 做：一共 70 行，分四步，每一步都能运行。

### 接入真实模型

把 [OpenRouter](https://openrouter.ai/) 的 key 写进仓库根目录的 `.env` 文件，git 会忽略这个文件。

```dotenv
OPENROUTER_API_KEY=sk-or-...
```

```bash
uv run python -m examples.01_chat   # 发一个请求
uv run python -m agent              # 在终端里和 Agent 对话
```

这个命令行程序会边生成边显示推理过程、工具调用和回答，并把每次会话存进 `sessions.db`。工作区（默认是当前目录）里的 `AGENTS.md` 会并入系统提示词（[说明](docs/phase3-agent-loop.md#the-projects-instructions)）。Shell 命令默认在沙箱里运行，只读、不能联网：Linux 上用 bubblewrap，macOS 上用 Seatbelt，加上 `--sandbox docker` 则改用 Docker。如果默认的沙箱启动不了，或者指定了 `--sandbox none`，命令就不经沙箱直接运行，但每条执行前都先让你确认。

| 选项 | 作用 |
| --- | --- |
| `--write` | 允许命令写入工作区 |
| `--network`、`--allow-domain D` | 前者允许命令联网，每条执行前都先问你；后者只放行域名 `D`，不用逐条确认 |
| `--session-id ID` | 恢复某次会话；聊天时，`/session` 列出已有的会话，`/session ID` 切换过去 |
| `--memory memory.json` | 跨会话保留记忆，每写入一条都先问你；上下文窗口用到 70% 时，会提醒模型赶在压缩之前把该记的存下来 |
| `--no-project-instructions` | 不把工作区的 `AGENTS.md` 放进系统提示词 |
| `--events` | 从标准输入读一个请求，边运行边输出 JSON 事件，每行一个，供[驱动这个 Agent 的程序](docs/phase27-orchestration.md#this-cookbooks-agent-as-a-worker)读取 |
| `--mcp .mcp.json` | 连接 MCP 服务器，工具的 schema 按需加载（[原理](docs/reference/tool-discovery.md)）；加上 `--mcp-tool-search auto`，工具定义不超过上下文窗口的 10% 时会提前全部加载；设了 `lazy_start` 的服务器，第一次被调用时才启动（[配置方法](docs/phase5-mcp.md#load-servers-eagerly-or-lazily)） |

环境变量 `OPENROUTER_MODEL` 用来选模型；把 `OPENROUTER_BASE_URL` 设成别的地址，就能接入其他兼容 Chat Completions 接口的服务。`--help` 会列出全部选项。

## The Agent Lab

[The Agent Lab](https://fishmingyu.github.io/agent-infra-cookbook/zh/) 是这份代码配套的互动课程，共十三个阶段，从发出第一个模型请求讲起，一直讲到能自我改进的 Agent；[学习路径](docs/learning-path.md)把它分成核心课和选修的进阶课。每一课都有一段可以逐步播放的动画图解、对应的源码和一个能运行的示例；每个阶段都有一道设计题，把学到的思路用到贯穿始终的报表助手上。学这门课不需要 API key，只有第一课的示例要调用真实模型。核心课、选修课和研究案例都有中文讲解，也可以读[英文版](https://fishmingyu.github.io/agent-infra-cookbook/)。

从[调用大模型](https://fishmingyu.github.io/agent-infra-cookbook/zh/learn/request.html)开始：自己拼一个请求，看看它的 JSON 请求体、模型的响应，以及流式返回的每个事件。想在本地构建和预览课程页面，见 [book/README.md](book/README.md)。

## 各阶段的章节

下表按课程的十三个阶段排列，列出每一章带你实现什么、对应哪些示例；同一章可能在几个阶段里出现。文件名里的 phase 编号只表示代码当初的编写顺序，和这里的阶段序号无关。第一次读，建议按[学习路径](docs/learning-path.md)里的核心课顺序来。章节文档目前只有英文版。

| 阶段 | 章节 | 你将实现 | 示例 |
| --- | --- | --- | --- |
| 1. Agent 基础 | [模型请求](docs/phase1-model.md) | 请求、响应解析、消息历史、流式输出和重试 | [`01`](examples/01_chat.py) [`02`](examples/02_stream.py) [`66`](examples/66_message_history.py) [`67`](examples/67_stream_pieces.py) [`54`](examples/54_retries.py) |
|  | [工具](docs/phase2-tools.md) | 函数 schema 和工具执行 | [`03`](examples/03_tools.py) |
|  | [一个文件写出 Agent](docs/one-file-agent.md) | 自己动手写 70 行：调用模型、记住对话、给它一个工具，再加上循环 | [`88`](examples/88_one_file_agent.py) |
|  | [Agent 循环](docs/phase3-agent-loop.md) | 每次请求都带上同一份系统提示词，不断把工具结果交回模型，直到它给出最终答案 | [`04`](examples/04_agent_loop.py) [`05`](examples/05_web_tools.py) [`47`](examples/47_system_prompt.py) |
|  | [上下文工程](docs/phase6-context-engineering.md) | 符合 JSON schema 的最终答案 | [`13`](examples/13_output.py) |
| 2. 上下文与记忆 | [上下文与会话](docs/phase4-context.md) | 保存会话、压缩会话、从历史里分叉，以及从保存好的摘要继续 | [`06`](examples/06_session.py) [`07`](examples/07_observe.py) [`28`](examples/28_compaction.py) [`37`](examples/37_branches.py) [`42`](examples/42_context_recovery.py) |
|  | [上下文工程](docs/phase6-context-engineering.md) | 能命中提示词缓存的稳定前缀，以及跨会话保留的记忆 | [`55`](examples/55_prompt_cache.py) [`14`](examples/14_memory.py) [`73`](examples/73_memory_flush.py) |
|  | [记忆检索](docs/phase11-retrieval.md) | 在指定范围内搜索保存的记忆和文档，以及搜索用的索引 | [`19`](examples/19_retrieval.py) [`49`](examples/49_documents.py) [`58`](examples/58_search_index.py) |
| 3. 扩展机制 | [上下文工程](docs/phase6-context-engineering.md) | 能改动某一次请求或工具调用的 hook，以及请求流水线 | [`12`](examples/12_context.py) [`48`](examples/48_request_pipeline.py) |
|  | [Skills 与工具发现](docs/phase9-skills.md) | 模型需要时才去读的 Skill | [`17`](examples/17_skills.py) |
|  | [MCP 客户端](docs/phase5-mcp.md) | MCP 连接，以及按需加载的工具 schema | [`11`](examples/11_mcp.py) [`25`](examples/25_mcp_discovery.py) |
| 4. 安全与权限 | [沙箱与安全](docs/phase5-safety.md) | 工具审批、拦截内网地址、在沙箱里运行命令，以及隔离级别 | [`08`](examples/08_safety.py) [`70`](examples/70_isolation.py) |
|  | [提示词注入与权限](docs/phase15-capabilities.md) | 标记不可信的数据，并在每次调用工具前检查权限 | [`23`](examples/23_capabilities.py) |
| 5. 编程 Agent | [编程工作区](docs/phase18-workspace.md) | 在同一个工作区里读文件、运行命令、改文件，改动还可以撤销 | [`50`](examples/50_workspace.py) [`59`](examples/59_workspace_layers.py) [`68`](examples/68_commands.py) |
| 6. 验证 | [验收检查](docs/phase28-done-check.md) | 由你的应用定义的检查：每个最终答案都要先通过它，没通过就退回给模型重做 | [`83`](examples/83_done_check.py) |
|  | [计划与验证](docs/phase10-planning.md) | 前置步骤通过检查后才能执行的步骤，以及模型在计划模式里写的计划 | [`18`](examples/18_planning.py) [`72`](examples/72_plan_mode.py) |
| 7. 长任务 | [持久化执行](docs/phase8-durable.md) | 用执行日志（journal）记录进度，主 Agent、子 Agent 和摘要任务重启后都能接着跑 | [`16`](examples/16_durable.py) [`31`](examples/31_task_phases.py) [`38`](examples/38_interactive_inputs.py) [`39`](examples/39_child_tree.py) [`40`](examples/40_response_records.py) [`41`](examples/41_model_steps.py) [`43`](examples/43_phase_scheduler.py) [`44`](examples/44_compaction_jobs.py) [`45`](examples/45_automatic_summaries.py) [`46`](examples/46_dependency_waits.py) |
|  | [跨重启的审批](docs/phase13-approvals.md) | 持久保存待处理的审批，批准只对当时的那一个操作有效 | [`21`](examples/21_approvals.py) |
|  | [常驻 Agent](docs/phase22-always-on.md) | 到设定时间、收到事件或子 Agent 完成时自动唤醒 | [`57`](examples/57_always_on.py) |
| 8. 大规模工具调用 | [Skills 与工具发现](docs/phase9-skills.md) | 模型搜索之后才拿到的工具定义 | [`69`](examples/69_tool_search.py) |
|  | [MCP 客户端](docs/phase5-mcp.md#load-servers-eagerly-or-lazily) | MCP 服务器的工具可以提前加载，也可以搜到再加载；服务器本身可以等到第一次调用时才启动 | [`74`](examples/74_mcp_loading.py) |
|  | [程序化工具调用](docs/phase12-programmatic.md) | 让模型写一段受限的代码来调用工具，每次调用仍受同一套策略约束 | [`20`](examples/20_programmatic.py) |
|  | [异步工具](docs/phase7-async-tools.md) | 在后台运行的工具，结果随下一次请求交给模型 | [`15`](examples/15_async_tools.py) |
| 9. 两个 Agent 之间 | [子 Agent](docs/phase5-subagents.md) | 在后台工作、完成后向主 Agent 汇报的子 Agent | [`10`](examples/10_subagents.py) [`56`](examples/56_async_subagents.py) [`32`](examples/32_durable_children.py) |
|  | [Agent 交接](docs/phase20-handoffs.md) | 把一次对话从一个 Agent 交给另一个，每个 Agent 有自己的指令和工具 | [`52`](examples/52_handoffs.py) |
|  | [Agent 团队](docs/phase21-agent-teams.md#one-message-between-two-agents) | 一个 Agent 给另一个 Agent 发消息，对方在下一次请求之前读到 | [`84`](examples/84_message_an_agent.py) |
|  | [共享状态](docs/phase14-coordination.md) | 几个 Agent 共同写的一份记录，拿着旧版本来写会被拒绝 | [`22`](examples/22_coordination.py) |
| 10. 一群 Agent | [Agent 集群（Agent Swarm）](docs/phase19-agent-swarm.md) | 对一批条目执行同一个任务，每个条目交给一个子 Agent，同时只跑几个 | [`51`](examples/51_agent_swarm.py) |
|  | [Agent 团队](docs/phase21-agent-teams.md) | 一个负责人和几个有名字的队友，共用一张任务列表 | [`53`](examples/53_agent_team.py) |
|  | [共享模型预算](docs/reference/shared-budget.md) | 主 Agent 和它的子 Agent 共用一份 token 额度 | [`29`](examples/29_shared_budget.py) |
| 11. 外部 Agent | [远程 Agent](docs/phase26-remote-agents.md) | 通过 A2A 协议对外提供自己的 Agent，也能把远程 Agent 当作子 Agent 来用 | [`75`](examples/75_a2a.py) |
|  | [编排](docs/phase27-orchestration.md) | 把 Claude Code、Codex CLI 和本项目的 Agent 这类 harness 当作 worker 进程来驱动；在同一个仓库里并行跑几个，各用各的 worktree；worker 可以向人或别的 worker 提问，得到回答再继续；用合并队列逐个评审、合并、检查它们的分支；同一次对话还能换一个 harness 接着进行 | [`76`](examples/76_drive_harness.py) [`77`](examples/77_isolate_workers.py) [`78`](examples/78_merge_queue.py) [`79`](examples/79_call_orchestrator.py) [`80`](examples/80_ask_a_worker.py) [`81`](examples/81_switch_harnesses.py) [`82`](examples/82_own_agent_worker.py) |
| 12. 评估 | [评估](docs/phase5-evaluation.md) | 带版本的任务、重复试验、通过率和用量 | [`86`](examples/86_repeated_trials.py) [`09`](examples/09_eval.py) |
|  | [运行结果与资源用量](docs/phase16-trajectory.md) | 给运行结果评分，保存每次试验的记录，从记录里还原发出的请求，并把一次运行跨进程的各个步骤串成一条 trace | [`24`](examples/24_trajectory.py) [`33`](examples/33_request_evidence.py) [`36`](examples/36_tracing.py) |
|  | [基准测试](docs/phase25-benchmarks.md) | 先用已知对错的 Agent 检验评分器，再给补丁评分，或者给一次运行留下的最终状态评分 | [`87`](examples/87_test_the_grader.py) [`64`](examples/64_resolved.py) [`65`](examples/65_final_state.py) |
| 13. 自我改进 | [把经验沉淀成提示词和 Skill](docs/phase23-prompts-and-skills.md) | 一个改进循环：评分器判定更好，改动才留下；先用在提示词上，再用在 Skill 上 | [`60`](examples/60_optimize_prompt.py) [`61`](examples/61_skills_from_experience.py) |
|  | [程序与工具的进化](docs/phase24-evolve-programs.md) | 让代码不断进化，连 Agent 自己的工具也能改，但碰不到评分器；再用 MAP-Elites 网格给每一类保留最好的一个 | [`62`](examples/62_evolve_program.py) [`63`](examples/63_self_edit.py) [`71`](examples/71_map_elites.py) |
|  | [递归自我改进](docs/phase29-recursive-improvement.md) | 改提示词要照着一份说明来做，这份说明也能改进：每份新说明都从同一个 Agent 起步，考得更好才留下 | [`85`](examples/85_improve_the_proposer.py) |

还有一章不在表里：[决策模型](docs/phase17-decisions.md)讲怎样让模型在给定的选项里做判断，结果经过校验，重启后也不会丢；示例是 [`26`](examples/26_decisions.py) [`30`](examples/30_decision_budget.py) [`35`](examples/35_decision_results.py)。它没有对应的课，和其他[课程没有讲到的运行时部分](docs/learning-path.md#runtime-the-course-does-not-teach)一起列在学习路径里。

按文件名运行示例，例如 `uv run python -m examples.66_message_history`。其中 `03` 到 `06`、`09` 和 `47` 默认调用真实模型，加上 `--offline` 才离线运行；`01_chat` 和 `02_stream` 只能调用真实模型；其余示例都离线运行，不需要 API key。`62` 和 `63` 还需要 bubblewrap 或 Seatbelt。

## 代码结构

```text
agent/
  errors.py  messages.py  http.py   各层共用的基础模块：错误、消息和 HTTP
  model/      和模型通信：HTTP 客户端、响应解析、流式输出
  tools/      模型能做的事：工具注册、网页、工作区文件，以及 shell/ 和它的沙箱
  mcp/        通过 stdio 或 HTTP 连接 MCP 服务器，使用它们的工具、资源和提示词；可以一起启动，也可以按需启动
  context/    模型看到的内容：会话与分支、压缩摘要及其写入记录、请求配置、上下文控制状态的检查点
  loop.py     一次运行：发请求、执行工具调用、把结果交回模型
  runtime.py  Agent：循环，加上会话和上下文控制
  ext/        建在运行时之上，每类工作一个包：
    memory/         保存的记忆、检索和搜索索引
    safety/         权限，以及不可信数据的来源追踪
    scale/          Skills 与工具发现、程序化工具调用、异步工具
    agents/         子 Agent、Agent 集群、交接、团队、协作，以及通过 A2A 连接的远程 Agent
    long_running/   持久化的工具与审批、中途引导、计划、常驻 Agent、追踪
    workspace/      检查点，以及暂存改动的覆盖层
    evaluation/     任务与试验、编程基准测试、预算、模型路由
    verification/   最终答案生效之前，由应用定义的检查
    improve/        经评分器确认才保留的提示词、Skill、程序，以及提出改动的那一方
    orchestration/  作为 worker 进程来驱动的外部 harness，以及指挥它们的 Agent
    scheduling/     持久化的分步任务、有明确父级的子 Agent、Agent 集群的任务派发
    recovery/       请求与响应的存档、模型步骤、摘要任务
    decisions/      让模型做判断的接口，以及决策日志
  cli.py      python -m agent
```

每一层只能导入排在它前面的层，由 [test_layers.py](tests/test_layers.py) 检查。[设计文档](docs/design.md)说明每一层负责什么、数据在哪里校验，以及可以从哪里扩展。

用 `uv run python -m pytest` 运行测试。测试里模型的回复都是预先写好的，HTTP 请求也只发往本地服务器，不需要 API key。

## 社区

<a href="https://discord.com/invite/AtrukE7Jpx"><img alt="加入 Discord" src="docs/assets/readme/badge-discord.svg" height="28"></a>

想提问、想分享你在这个运行时上做出来的东西，或者哪一课没看懂、哪里读着费劲，都欢迎来 [Discord](https://discord.com/invite/AtrukE7Jpx) 说一声。Bug 和文档问题请在 [issues](https://github.com/fishmingyu/agent-infra-cookbook/issues) 里提。

欢迎参与贡献，尤其是新的课、新的章节和新的示例。[CONTRIBUTING.md](CONTRIBUTING.md) 写了怎么准备环境，以及 pull request 要遵守哪些约定。

## 许可证

[MIT](LICENSE)。课程页面用到的字体和图标各有自己的许可证：[字体的 OFL](book/learn/lab-fonts-OFL.txt) 和 [Lucide 图标的许可证](book/learn/lucide-LICENSE.txt)。
