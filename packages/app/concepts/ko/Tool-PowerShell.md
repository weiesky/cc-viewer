# PowerShell

PowerShell 명령을 기본으로 실행합니다. Windows에서는 기본 셸 도구이며, Linux, macOS, WSL에서는 `Bash`의 옵트인 대안입니다 (PowerShell 7+ 필요).

## 사용 시점

- Windows에서 셸 명령 실행 — PowerShell이 네이티브 환경인 곳
- PowerShell cmdlet, 객체 또는 `.ps1` 파일에 의존하는 스크립트
- macOS/Linux의 Unix 스타일 파이프라인에는 **사용하지 않습니다** — 명시적으로 옵트인하지 않는 한 `Bash`가 기본으로 남아 있습니다

## 활성화

- Git Bash가 없는 Windows: 자동으로 활성화됩니다.
- Git Bash가 있는 Windows: claude.ai 및 Console 계정의 경우 기본적으로 켜져 있습니다.
- Linux, macOS, WSL: `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`로 옵트인하며, PowerShell 7 이상이 설치되어 있어야 합니다.

## 매개변수

- `command` (문자열, 필수): 실행할 PowerShell 명령 또는 스크립트.
- 기타 매개변수 (설명, 타임아웃, 백그라운드 실행)는 `Bash` 도구의 모델을 따릅니다. 세션에 제공된 스키마를 확인하십시오.

## 참고사항

- 출력, 종료 코드, 백그라운드 실행은 `Bash` 도구처럼 동작하지만, 인터프리터는 `pwsh`/`powershell`입니다 — 따옴표, 이스케이프, 경로 구분자는 PowerShell 규칙을 따릅니다.
- `Bash`와 `PowerShell`이 모두 사용 가능할 때는 스크립트 언어에 맞는 것을 선택하십시오. 한 셸을 다른 셸 안에 감싸지 마십시오.
