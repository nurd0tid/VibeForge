/** State-management strategies supported by generated Flutter projects. */
export const stateManagements = ['native', 'provider', 'riverpod', 'getx', 'bloc', 'cubit'] as const;
export type StateManagement = (typeof stateManagements)[number];

export const stateManagementLabels: Record<StateManagement, string> = {
  native: 'Flutter Native (ChangeNotifier)',
  provider: 'Provider',
  riverpod: 'Riverpod',
  getx: 'GetX',
  bloc: 'BLoC',
  cubit: 'Cubit',
};

/** The package imported by generated code, or undefined for Flutter Native. */
export const stateManagementPackage: Record<StateManagement, string | undefined> = {
  native: undefined,
  provider: 'provider',
  riverpod: 'flutter_riverpod',
  getx: 'get',
  bloc: 'flutter_bloc',
  cubit: 'flutter_bloc',
};

export const stateManagementOf = (value: { stateManagement?: StateManagement }): StateManagement => value.stateManagement ?? 'native';
